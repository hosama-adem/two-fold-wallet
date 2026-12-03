package merchant_test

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
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/history"
	"github.com/hosama-adem/twofold/backend/internal/idempotency"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/limit"
	"github.com/hosama-adem/twofold/backend/internal/merchant"
	"github.com/hosama-adem/twofold/backend/internal/pin"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpserver"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/platform/openapi"
	"github.com/hosama-adem/twofold/backend/internal/platform/ratelimit"
	"github.com/hosama-adem/twofold/backend/internal/session"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

const testPIN = "2468"

// TestTamperedQRIsRefusedAndARealOnePaysOnce is the Day 37 "done when":
// an altered amount or merchant id moves nothing, the signed code pays the
// shop exactly once, and the 1% fee comes out of the shop, not the customer.
func TestTamperedQRIsRefusedAndARealOnePaysOnce(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	sms := &auth.RecordingSMSSender{}
	srv := newServer(t, pool, sms)
	check := contractChecker(t)
	ctx := context.Background()

	shopPhone, customerPhone, otherShopPhone := uniquePhone(), uniquePhone(), uniquePhone()
	registerVerifyPIN(t, srv, sms, shopPhone, "Hawassa Buna")
	registerVerifyPIN(t, srv, sms, customerPhone, "Selam Bekele")
	registerVerifyPIN(t, srv, sms, otherShopPhone, "Other Shop")
	shopToken := login(t, srv, shopPhone)
	customerToken := login(t, srv, customerPhone)
	otherToken := login(t, srv, otherShopPhone)

	// Tier 0 cannot open a shop.
	rec := postJSON(t, srv, "/v1/merchants", shopToken, "", map[string]any{"display_name": "Hawassa Buna", "category": "food_drink"})
	check(http.MethodPost, "/v1/merchants", rec)
	assertProblem(t, rec, http.StatusForbidden, merchant.CodeTierRequired)

	setTier(t, ctx, pool, shopPhone, 2)
	setTier(t, ctx, pool, otherShopPhone, 2)
	rec = postJSON(t, srv, "/v1/merchants", shopToken, "", map[string]any{"display_name": "Hawassa Buna", "category": "food_drink"})
	check(http.MethodPost, "/v1/merchants", rec)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status=%d body=%s", rec.Code, rec.Body.String())
	}
	var profile merchant.Profile
	mustJSON(t, rec, &profile)

	rec = postJSON(t, srv, "/v1/merchants", shopToken, "", map[string]any{"display_name": "Again"})
	assertProblem(t, rec, http.StatusConflict, merchant.CodeMerchantExists)

	rec = postJSON(t, srv, "/v1/merchants", otherToken, "", map[string]any{"display_name": "Other Shop", "category": "retail"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("other create status=%d body=%s", rec.Code, rec.Body.String())
	}
	var other merchant.Profile
	mustJSON(t, rec, &other)

	rec = get(t, srv, "/v1/merchants/me/qr?amount_minor=30000", shopToken)
	check(http.MethodGet, "/v1/merchants/me/qr", rec)
	if rec.Code != http.StatusOK {
		t.Fatalf("qr status=%d body=%s", rec.Code, rec.Body.String())
	}
	var qr merchant.QR
	mustJSON(t, rec, &qr)

	customerAccount := accountID(t, ctx, pool, customerPhone)
	shopAccount := accountID(t, ctx, pool, shopPhone)
	fund(t, ctx, pool, customerAccount, 100_000)

	tampered := map[string]string{
		"amount":   strings.Replace(qr.Payload, "a=30000", "a=100", 1),
		"merchant": strings.Replace(qr.Payload, profile.ID.String(), other.ID.String(), 1),
		"dropped":  strings.Replace(qr.Payload, "&a=30000", "", 1),
	}
	for name, payload := range tampered {
		rec = postJSON(t, srv, "/v1/merchant-payments/preview", customerToken, "", map[string]any{"payload": payload})
		check(http.MethodPost, "/v1/merchant-payments/preview", rec)
		assertProblem(t, rec, http.StatusUnprocessableEntity, merchant.CodeInvalidQR)

		rec = postJSON(t, srv, "/v1/merchant-payments", customerToken, uuid.NewString(), map[string]any{
			"payload": payload, "amount_minor": 100, "pin": testPIN,
		})
		check(http.MethodPost, "/v1/merchant-payments", rec)
		if rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("%s: tampered pay status=%d body=%s", name, rec.Code, rec.Body.String())
		}
	}
	if got := balance(t, ctx, pool, customerAccount); got != 100_000 {
		t.Fatalf("customer balance after tampered attempts=%d want 100000", got)
	}

	// A fixed-amount code refuses a different amount even with a valid signature.
	rec = postJSON(t, srv, "/v1/merchant-payments", customerToken, uuid.NewString(), map[string]any{
		"payload": qr.Payload, "amount_minor": 100, "pin": testPIN,
	})
	assertProblem(t, rec, http.StatusUnprocessableEntity, merchant.CodeQRAmountMismatch)

	rec = postJSON(t, srv, "/v1/merchant-payments/preview", customerToken, "", map[string]any{"payload": qr.Payload})
	check(http.MethodPost, "/v1/merchant-payments/preview", rec)
	var preview merchant.Preview
	mustJSON(t, rec, &preview)
	if !preview.AmountFixed || preview.AmountMinor != 30_000 || preview.FeeMinor != 0 || preview.TotalDebitMinor != 30_000 {
		t.Fatalf("preview=%+v", preview)
	}
	if preview.Merchant.DisplayName != "Hawassa Buna" {
		t.Fatalf("preview merchant=%+v", preview.Merchant)
	}

	idem := uuid.NewString()
	rec = postJSON(t, srv, "/v1/merchant-payments", customerToken, idem, map[string]any{"payload": qr.Payload, "pin": testPIN})
	check(http.MethodPost, "/v1/merchant-payments", rec)
	if rec.Code != http.StatusCreated {
		t.Fatalf("pay status=%d body=%s", rec.Code, rec.Body.String())
	}
	var paid merchant.PayResult
	mustJSON(t, rec, &paid)
	if paid.Transaction.Kind != "merchant_payment" || paid.Transaction.AmountMinor != 30_000 || paid.Transaction.FeeMinor != 300 {
		t.Fatalf("transaction=%+v", paid.Transaction)
	}

	// A second tap with the same key replays; it does not charge again.
	rec = postJSON(t, srv, "/v1/merchant-payments", customerToken, idem, map[string]any{"payload": qr.Payload, "pin": testPIN})
	if rec.Code != http.StatusCreated {
		t.Fatalf("replay status=%d body=%s", rec.Code, rec.Body.String())
	}
	var replay merchant.PayResult
	mustJSON(t, rec, &replay)
	if replay.Transaction.ID != paid.Transaction.ID {
		t.Fatalf("replay txn=%s want %s", replay.Transaction.ID, paid.Transaction.ID)
	}

	var count int
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FROM transactions
		WHERE kind = 'merchant_payment' AND initiator_user_id = (SELECT id FROM users WHERE phone_e164 = $1)
	`, customerPhone).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("merchant payments=%d want 1", count)
	}
	if got := balance(t, ctx, pool, customerAccount); got != 70_000 {
		t.Fatalf("customer balance=%d want 70000 (no fee for the payer)", got)
	}
	if got := balance(t, ctx, pool, shopAccount); got != 29_700 {
		t.Fatalf("shop balance=%d want 29700 (sale less 1%%)", got)
	}

	// The typed code is the camera-free path: same shop, customer types the amount.
	rec = postJSON(t, srv, "/v1/merchant-payments", customerToken, uuid.NewString(), map[string]any{
		"code": strings.ToLower(profile.Code), "amount_minor": 5_000, "pin": testPIN,
	})
	check(http.MethodPost, "/v1/merchant-payments", rec)
	if rec.Code != http.StatusCreated {
		t.Fatalf("code pay status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := balance(t, ctx, pool, shopAccount); got != 29_700+4_950 {
		t.Fatalf("shop balance after code pay=%d want %d", got, 29_700+4_950)
	}

	rec = postJSON(t, srv, "/v1/merchant-payments", customerToken, uuid.NewString(), map[string]any{
		"code": "ZZZZ-ZZZZ", "amount_minor": 5_000, "pin": testPIN,
	})
	assertProblem(t, rec, http.StatusNotFound, merchant.CodeMerchantNotFound)

	// A shop cannot pay itself.
	rec = postJSON(t, srv, "/v1/merchant-payments/preview", shopToken, "", map[string]any{"payload": qr.Payload})
	assertProblem(t, rec, http.StatusUnprocessableEntity, transfer.CodeSelfTransfer)

	// History: the payer sees no fee; the shop sees the sale less the fee.
	assertHistory(t, srv, customerToken, paid.Transaction.Reference, 0, -30_000)
	assertHistory(t, srv, shopToken, paid.Transaction.Reference, 300, 29_700)
}

func assertHistory(t *testing.T, srv *httpserver.Server, token, reference string, wantFee, wantSigned int64) {
	t.Helper()
	rec := get(t, srv, "/v1/transactions?kind=merchant_payment&limit=100", token)
	if rec.Code != http.StatusOK {
		t.Fatalf("history status=%d body=%s", rec.Code, rec.Body.String())
	}
	var list struct {
		Items []struct {
			Reference         string `json:"reference"`
			FeeMinor          int64  `json:"fee_minor"`
			SignedAmountMinor int64  `json:"signed_amount_minor"`
		} `json:"items"`
	}
	mustJSON(t, rec, &list)
	for _, item := range list.Items {
		if item.Reference != reference {
			continue
		}
		if item.FeeMinor != wantFee || item.SignedAmountMinor != wantSigned {
			t.Fatalf("history %s fee=%d signed=%d want %d %d", reference, item.FeeMinor, item.SignedAmountMinor, wantFee, wantSigned)
		}
		return
	}
	t.Fatalf("history missing %s", reference)
}

func contractChecker(t *testing.T) func(method, path string, rec *httptest.ResponseRecorder) {
	t.Helper()
	ctx := context.Background()
	doc, err := openapi.Load(ctx)
	if err != nil {
		t.Fatal(err)
	}
	v, err := openapi.NewValidator(doc)
	if err != nil {
		t.Fatal(err)
	}
	return func(method, path string, rec *httptest.ResponseRecorder) {
		t.Helper()
		if err := v.CheckRecorder(ctx, method, path, rec); err != nil {
			t.Fatalf("%s %s status=%d: %v\nbody=%s", method, path, rec.Code, err, rec.Body.String())
		}
	}
}

func newServer(t *testing.T, pool *pgxpool.Pool, sms *auth.RecordingSMSSender) *httpserver.Server {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	users := user.NewRepository(pool)
	sessions := session.NewRepository(pool)
	audits := audit.NewRecorder(pool)
	tokens, err := auth.NewTokenSigner(loadPEM(t), "dev-1", 15*time.Minute, nil)
	if err != nil {
		t.Fatal(err)
	}
	wallets := wallet.NewService(pool)
	pins := pin.New(pin.Deps{Users: users, Audit: audits, Match: auth.VerifyPIN, Log: log})
	svc := auth.NewService(auth.ServiceDeps{
		Users: users, Sessions: sessions, Tokens: tokens, Audit: audits, Pins: pins,
		Pool: pool, Wallets: wallets, Limits: limit.NewService(pool), SMS: sms, Log: log,
		RefreshTTL: 30 * 24 * time.Hour,
	})
	authHandler := auth.NewHandler(svc, ratelimit.NewMemory(ratelimit.Config{Burst: 1000, Window: time.Minute}))
	idemStore := idempotency.NewStore(pool)
	transfers := transfer.NewService(pool)
	merchantHandler := merchant.NewHandler(
		merchant.NewService(pool, transfers),
		pins,
		authHandler.RequireAccess(),
		idempotency.Middleware(idemStore, auth.UserIDFromContext),
		auth.UserIDFromContext,
	)
	historyHandler := history.NewHandler(history.NewService(pool), authHandler.RequireAccess(), auth.UserIDFromContext)
	return httpserver.New(config.Config{AppEnv: "test", HTTPAddr: ":0"}, pool, log, httpserver.Options{
		Auth:      authHandler,
		Merchants: merchantHandler,
		History:   historyHandler,
	})
}

func registerVerifyPIN(t *testing.T, srv *httpserver.Server, sms *auth.RecordingSMSSender, phone, name string) {
	t.Helper()
	rec := postJSON(t, srv, "/v1/auth/register", "", "", map[string]string{
		"phone": phone, "password": "correct-horse-1", "display_name": name,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("register status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = postJSON(t, srv, "/v1/auth/verify-phone", "", "", map[string]string{
		"phone": phone, "code": sms.LastCode,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("verify status=%d body=%s", rec.Code, rec.Body.String())
	}
	tok := login(t, srv, phone)
	rec = send(t, srv, http.MethodPut, "/v1/me/pin", tok, "", map[string]string{
		"password": "correct-horse-1", "pin": testPIN,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("set pin status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func login(t *testing.T, srv *httpserver.Server, phone string) string {
	t.Helper()
	rec := postJSON(t, srv, "/v1/auth/login", "", "", map[string]string{
		"phone": phone, "password": "correct-horse-1",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("login status=%d body=%s", rec.Code, rec.Body.String())
	}
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &tok); err != nil || tok.AccessToken == "" {
		t.Fatalf("token: %v body=%s", err, rec.Body.String())
	}
	return tok.AccessToken
}

func setTier(t *testing.T, ctx context.Context, pool *pgxpool.Pool, phone string, tier int) {
	t.Helper()
	if _, err := pool.Exec(ctx, `UPDATE users SET kyc_tier = $1 WHERE phone_e164 = $2`, tier, phone); err != nil {
		t.Fatal(err)
	}
}

func accountID(t *testing.T, ctx context.Context, pool *pgxpool.Pool, phone string) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(ctx, `
		SELECT w.account_id FROM wallets w JOIN users u ON u.id = w.user_id
		WHERE u.phone_e164 = $1 AND w.currency = 'ETB'
	`, phone).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func balance(t *testing.T, ctx context.Context, pool *pgxpool.Pool, account uuid.UUID) int64 {
	t.Helper()
	var b int64
	if err := pool.QueryRow(ctx, `SELECT balance_minor FROM accounts WHERE id = $1`, account).Scan(&b); err != nil {
		t.Fatal(err)
	}
	return b
}

func fund(t *testing.T, ctx context.Context, pool *pgxpool.Pool, walletAccount uuid.UUID, amount int64) {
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
	defer tx.Rollback(ctx)
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func assertProblem(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status=%d want %d body=%s", rec.Code, status, rec.Body.String())
	}
	var p httpx.Problem
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	if p.Code != code {
		t.Fatalf("code=%q want %q", p.Code, code)
	}
}

func mustJSON(t *testing.T, rec *httptest.ResponseRecorder, out any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
}

func get(t *testing.T, srv *httpserver.Server, path, bearer string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	srv.Engine().ServeHTTP(rec, req)
	return rec
}

func postJSON(t *testing.T, srv *httpserver.Server, path, bearer, idem string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return send(t, srv, http.MethodPost, path, bearer, idem, body)
}

func send(t *testing.T, srv *httpserver.Server, method, path, bearer, idem string, body any) *httptest.ResponseRecorder {
	t.Helper()
	b, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	if idem != "" {
		req.Header.Set("Idempotency-Key", idem)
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
	b, err := os.ReadFile(filepath.Join(filepath.Dir(file), "..", "auth", "testdata", "jwt_ed25519.pem"))
	if err != nil {
		t.Fatal(err)
	}
	return b
}
