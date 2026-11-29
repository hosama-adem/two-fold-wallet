package security_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/funding"
	"github.com/hosama-adem/twofold/backend/internal/history"
	"github.com/hosama-adem/twofold/backend/internal/idempotency"
	"github.com/hosama-adem/twofold/backend/internal/kyc"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/limit"
	"github.com/hosama-adem/twofold/backend/internal/moneyrequest"
	"github.com/hosama-adem/twofold/backend/internal/notification"
	"github.com/hosama-adem/twofold/backend/internal/pin"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpserver"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/platform/openapi"
	"github.com/hosama-adem/twofold/backend/internal/platform/ratelimit"
	"github.com/hosama-adem/twofold/backend/internal/provider"
	"github.com/hosama-adem/twofold/backend/internal/security"
	"github.com/hosama-adem/twofold/backend/internal/session"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

const (
	testPassword = "correct-horse-1"
	testPIN      = "2468"
	hmacSecret   = "test-bola-hmac-secret"
)

// TestBOLABobCannotTouchAliceIDs is the Day 28 suite (issue #65).
// For every ID-bearing customer route, Bob authenticates and uses Alice's id → 404.
func TestBOLABobCannotTouchAliceIDs(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	ctx := context.Background()
	doc, err := openapi.Load(ctx)
	if err != nil {
		t.Fatal(err)
	}

	pool := testutil.Postgres(t)
	sms := &auth.RecordingSMSSender{}
	rail := newFakeRail(hmacSecret)
	srv := newBOLAServer(t, pool, sms, rail)

	alicePhone := uniquePhone()
	bobPhone := uniquePhone()
	charliePhone := uniquePhone()

	registerVerifyPIN(t, srv, sms, alicePhone, "Alice Bekele")
	registerVerifyPIN(t, srv, sms, bobPhone, "Bob Bekele")
	registerVerifyPIN(t, srv, sms, charliePhone, "Charlie Bekele")

	// Two logins so Alice has a non-current session Bob can try to revoke.
	_ = login(t, srv, alicePhone)
	aliceTok := login(t, srv, alicePhone)
	bobTok := login(t, srv, bobPhone)
	charlieTok := login(t, srv, charliePhone)

	aliceUser, aliceWallet := userAndWallet(t, ctx, pool, alicePhone)
	_, charlieWallet := userAndWallet(t, ctx, pool, charliePhone)
	aliceAccount, _ := walletIDs(t, ctx, pool, alicePhone)

	if _, err := pool.Exec(ctx, `UPDATE users SET kyc_tier = 1 WHERE phone_e164 = $1`, alicePhone); err != nil {
		t.Fatal(err)
	}
	fundWallet(t, ctx, pool, aliceAccount, 100_000)

	aliceSessionID := aliceNonCurrentSession(t, srv, aliceTok)
	aliceTxnRef := seedAliceReceipt(t, ctx, pool, aliceUser, aliceWallet, charlieWallet)
	aliceRequest := createRequest(t, srv, aliceTok, charliePhone, 1_000, "bola request")
	aliceTopUp := createTopUp(t, srv, aliceTok, "telebirr", 5_000)
	aliceDest := createDestination(t, srv, aliceTok, alicePhone)
	// Tier 1 has no cash_out fee_rules row → fee is 0 (see fee.ForAmount).
	aliceWithdrawal := createWithdrawal(t, srv, aliceTok, aliceDest.ID, 2_000, 0)
	aliceNotification := seedAliceNotification(t, ctx, pool, aliceUser)

	_ = charlieTok // charlie only receives Alice's request

	type bolaCase struct {
		key     string
		method  string
		path    string
		body    any
		headers map[string]string
	}

	cases := []bolaCase{
		{
			key:    "DELETE /v1/me/sessions/{id}",
			method: http.MethodDelete,
			path:   "/v1/me/sessions/" + aliceSessionID,
		},
		{
			key:    "GET /v1/transactions/{reference}",
			method: http.MethodGet,
			path:   "/v1/transactions/" + aliceTxnRef,
		},
		{
			key:     "POST /v1/requests/{id}/pay",
			method:  http.MethodPost,
			path:    "/v1/requests/" + aliceRequest.ID.String() + "/pay",
			body:    map[string]any{"pin": testPIN, "expected_fee_minor": 0},
			headers: map[string]string{"Idempotency-Key": uuid.NewString()},
		},
		{
			key:    "POST /v1/requests/{id}/decline",
			method: http.MethodPost,
			path:   "/v1/requests/" + aliceRequest.ID.String() + "/decline",
			body:   map[string]any{},
		},
		{
			key:    "POST /v1/requests/{id}/cancel",
			method: http.MethodPost,
			path:   "/v1/requests/" + aliceRequest.ID.String() + "/cancel",
			body:   map[string]any{},
		},
		{
			key:    "GET /v1/topups/{id}",
			method: http.MethodGet,
			path:   "/v1/topups/" + aliceTopUp.ID.String(),
		},
		{
			key:    "DELETE /v1/payout-destinations/{id}",
			method: http.MethodDelete,
			path:   "/v1/payout-destinations/" + aliceDest.ID.String(),
		},
		{
			key:    "GET /v1/withdrawals/{id}",
			method: http.MethodGet,
			path:   "/v1/withdrawals/" + aliceWithdrawal.ID.String(),
		},
		{
			key:    "POST /v1/notifications/{id}/read",
			method: http.MethodPost,
			path:   "/v1/notifications/" + aliceNotification.String() + "/read",
			body:   map[string]any{},
		},
	}

	covered := make(map[string]struct{}, len(cases))
	for _, tc := range cases {
		covered[tc.key] = struct{}{}
	}
	if err := security.RequireBOLACoverage(doc, covered); err != nil {
		t.Fatal(err)
	}

	for _, tc := range cases {
		t.Run(tc.key, func(t *testing.T) {
			rec := doJSON(t, srv, tc.method, tc.path, bobTok, tc.body, tc.headers)
			assertNotFound(t, rec)
		})
	}
}

func assertNotFound(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status=%d want 404 body=%s", rec.Code, rec.Body.String())
	}
	var p httpx.Problem
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("problem json: %v body=%s", err, rec.Body.String())
	}
	if p.Code != "not_found" {
		t.Fatalf("code=%q want not_found", p.Code)
	}
}

func aliceNonCurrentSession(t *testing.T, srv *httpserver.Server, aliceTok string) string {
	t.Helper()
	rec := doJSON(t, srv, http.MethodGet, "/v1/me/sessions", aliceTok, nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("sessions=%d %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Sessions []struct {
			ID      string `json:"id"`
			Current bool   `json:"current"`
		} `json:"sessions"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	for _, s := range payload.Sessions {
		if !s.Current {
			return s.ID
		}
	}
	t.Fatal("alice has no non-current session")
	return ""
}

func seedAliceReceipt(t *testing.T, ctx context.Context, pool *pgxpool.Pool, aliceUser, aliceWallet, charlieWallet uuid.UUID) string {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	ref := "BOLA-" + id.String()
	_, err := pool.Exec(ctx, `
		INSERT INTO transactions (
			id, reference, kind, status, initiator_user_id,
			from_wallet_id, to_wallet_id, amount_minor, fee_minor, currency,
			created_at, completed_at
		) VALUES ($1,$2,'p2p','completed',$3,$4,$5,100,0,'ETB',now(),now())
	`, id, ref, aliceUser, aliceWallet, charlieWallet)
	if err != nil {
		t.Fatalf("seed receipt: %v", err)
	}
	return ref
}

func seedAliceNotification(t *testing.T, ctx context.Context, pool *pgxpool.Pool, aliceUser uuid.UUID) uuid.UUID {
	t.Helper()
	eventID := uuid.Must(uuid.NewV7())
	if _, err := pool.Exec(ctx, `
		INSERT INTO outbox_events (id, topic, payload)
		VALUES ($1, 'transfer.completed', '{}'::jsonb)
	`, eventID); err != nil {
		t.Fatalf("outbox: %v", err)
	}
	notifID := uuid.Must(uuid.NewV7())
	if _, err := pool.Exec(ctx, `
		INSERT INTO notifications (id, user_id, outbox_event_id, topic, title, body, data)
		VALUES ($1, $2, $3, 'transfer.completed', 'Paid', 'Alice got paid', '{}'::jsonb)
	`, notifID, aliceUser, eventID); err != nil {
		t.Fatalf("notification: %v", err)
	}
	return notifID
}

func createRequest(t *testing.T, srv *httpserver.Server, token, payerPhone string, amount int64, note string) moneyrequest.Request {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/v1/requests", token, map[string]any{
		"payer":        payerPhone,
		"amount_minor": amount,
		"currency":     "ETB",
		"note":         note,
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create request=%d %s", rec.Code, rec.Body.String())
	}
	var out moneyrequest.Request
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

type topUpResp struct {
	ID uuid.UUID `json:"id"`
}

func createTopUp(t *testing.T, srv *httpserver.Server, token, providerName string, amount int64) topUpResp {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/v1/topups", token, map[string]any{
		"provider":     providerName,
		"amount_minor": amount,
		"currency":     "ETB",
	}, map[string]string{"Idempotency-Key": uuid.NewString()})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create topup=%d %s", rec.Code, rec.Body.String())
	}
	var wrap struct {
		TopUp topUpResp `json:"top_up"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &wrap); err != nil {
		t.Fatal(err)
	}
	return wrap.TopUp
}

type destResp struct {
	ID uuid.UUID `json:"id"`
}

func createDestination(t *testing.T, srv *httpserver.Server, token, phone string) destResp {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/v1/payout-destinations", token, map[string]any{
		"provider":   "telebirr",
		"kind":       "mobile_money",
		"label":      "Alice Telebirr",
		"identifier": phone,
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create destination=%d %s", rec.Code, rec.Body.String())
	}
	var out destResp
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func createWithdrawal(t *testing.T, srv *httpserver.Server, token string, destID uuid.UUID, amount, expectedFee int64) funding.Withdrawal {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/v1/withdrawals", token, map[string]any{
		"destination_id":     destID.String(),
		"amount_minor":       amount,
		"currency":           "ETB",
		"pin":                testPIN,
		"expected_fee_minor": expectedFee,
	}, map[string]string{"Idempotency-Key": uuid.NewString()})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create withdrawal=%d %s", rec.Code, rec.Body.String())
	}
	var out funding.Withdrawal
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func newBOLAServer(t *testing.T, pool *pgxpool.Pool, sms auth.SMSSender, rail provider.Provider) *httpserver.Server {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	users := user.NewRepository(pool)
	sessions := session.NewRepository(pool)
	audits := audit.NewRecorder(pool)
	wallets := wallet.NewService(pool)
	pins := pin.New(pin.Deps{Users: users, Audit: audits, Match: auth.VerifyPIN, Log: log})
	tokens, err := auth.NewTokenSigner(loadPEM(t), "test", 15*time.Minute, nil)
	if err != nil {
		t.Fatal(err)
	}
	authSvc := auth.NewService(auth.ServiceDeps{
		Users: users, Sessions: sessions, Tokens: tokens, Audit: audits, Pins: pins,
		Pool: pool, Wallets: wallets, Limits: limit.NewService(pool), SMS: sms, Log: log,
		RefreshTTL: time.Hour,
	})
	authHandler := auth.NewHandler(authSvc, ratelimit.NewMemory(ratelimit.Config{Burst: 1000, Window: time.Minute}))
	idemStore := idempotency.NewStore(pool)
	transfers := transfer.NewService(pool)
	box, err := funding.NewSecretBox("twofold-dev-payout-key-32bytes!!")
	if err != nil {
		t.Fatal(err)
	}
	fundingSvc := funding.NewService(pool, rail, audits, box, log)
	return httpserver.New(config.Config{AppEnv: "test", HTTPAddr: ":0"}, pool, log, httpserver.Options{
		Auth:    authHandler,
		Wallets: wallet.NewHandler(wallets, authHandler.RequireAccess(), auth.UserIDFromContext),
		Transfers: transfer.NewHandler(
			transfers, pins, authHandler.RequireAccess(),
			idempotency.Middleware(idemStore, auth.UserIDFromContext),
			auth.UserIDFromContext,
		),
		KYC:     kyc.NewHandler(kyc.NewService(pool), authHandler.RequireAccess(), auth.UserIDFromContext),
		History: history.NewHandler(history.NewService(pool), authHandler.RequireAccess(), auth.UserIDFromContext),
		MoneyRequests: moneyrequest.NewHandler(
			moneyrequest.NewService(pool, transfers), pins,
			authHandler.RequireAccess(),
			idempotency.Middleware(idemStore, auth.UserIDFromContext),
			auth.UserIDFromContext,
		),
		Funding: funding.NewHandler(
			fundingSvc, pins, authHandler.RequireAccess(),
			idempotency.Middleware(idemStore, auth.UserIDFromContext),
			auth.UserIDFromContext,
		),
		Notifications: notification.NewHandler(
			notification.NewService(pool),
			authHandler.RequireAccess(),
			auth.UserIDFromContext,
		),
	})
}

func registerVerifyPIN(t *testing.T, srv *httpserver.Server, sms *auth.RecordingSMSSender, phone, name string) {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/v1/auth/register", "", map[string]string{
		"phone": phone, "password": testPassword, "display_name": name,
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("register=%d %s", rec.Code, rec.Body.String())
	}
	rec = doJSON(t, srv, http.MethodPost, "/v1/auth/verify-phone", "", map[string]string{
		"phone": phone, "code": sms.LastCode,
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("verify=%d %s", rec.Code, rec.Body.String())
	}
	tok := login(t, srv, phone)
	rec = doJSON(t, srv, http.MethodPut, "/v1/me/pin", tok, map[string]string{
		"password": testPassword, "pin": testPIN,
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("set pin=%d %s", rec.Code, rec.Body.String())
	}
}

func login(t *testing.T, srv *httpserver.Server, phone string) string {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/v1/auth/login", "", map[string]string{
		"phone": phone, "password": testPassword,
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("login=%d %s", rec.Code, rec.Body.String())
	}
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &tok); err != nil || tok.AccessToken == "" {
		t.Fatalf("token: %v", err)
	}
	return tok.AccessToken
}

func userAndWallet(t *testing.T, ctx context.Context, pool *pgxpool.Pool, phone string) (userID, walletID uuid.UUID) {
	t.Helper()
	err := pool.QueryRow(ctx, `
		SELECT u.id, w.id
		FROM users u JOIN wallets w ON w.user_id = u.id
		WHERE u.phone_e164 = $1 AND w.currency = 'ETB'
	`, phone).Scan(&userID, &walletID)
	if err != nil {
		t.Fatal(err)
	}
	return userID, walletID
}

func walletIDs(t *testing.T, ctx context.Context, pool *pgxpool.Pool, phone string) (accountID, walletID uuid.UUID) {
	t.Helper()
	err := pool.QueryRow(ctx, `
		SELECT w.account_id, w.id
		FROM wallets w JOIN users u ON u.id = w.user_id
		WHERE u.phone_e164 = $1 AND w.currency = 'ETB'
	`, phone).Scan(&accountID, &walletID)
	if err != nil {
		t.Fatal(err)
	}
	return accountID, walletID
}

func fundWallet(t *testing.T, ctx context.Context, pool *pgxpool.Pool, walletAccount uuid.UUID, amount int64) {
	t.Helper()
	clearing, err := ledgerdb.New(pool).GetAccountByCode(ctx, ledger.CodeProviderClearingTelebirr)
	if err != nil {
		t.Fatal(err)
	}
	money, err := ledger.NewMoney(amount, ledger.CurrencyETB)
	if err != nil {
		t.Fatal(err)
	}
	debit, err := ledger.NewLine(clearing.ID, ledger.Debit, money)
	if err != nil {
		t.Fatal(err)
	}
	credit, err := ledger.NewLine(walletAccount, ledger.Credit, money)
	if err != nil {
		t.Fatal(err)
	}
	journal, err := ledger.NewJournal(ledger.KindTopUp, []ledger.Line{debit, credit})
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func doJSON(t *testing.T, srv *httpserver.Server, method, path, bearer string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, r)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	srv.Engine().ServeHTTP(rec, req)
	return rec
}

func uniquePhone() string {
	n, err := rand.Int(rand.Reader, big.NewInt(100_000_000))
	if err != nil {
		panic(err)
	}
	return fmt.Sprintf("+2519%08d", n.Int64())
}

func loadPEM(t *testing.T) []byte {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	path := filepath.Join(filepath.Dir(file), "..", "auth", "testdata", "jwt_ed25519.pem")
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
