package admin_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base32"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/admin"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/limit"
	"github.com/hosama-adem/twofold/backend/internal/pin"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpserver"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/platform/openapi"
	"github.com/hosama-adem/twofold/backend/internal/platform/ratelimit"
	"github.com/hosama-adem/twofold/backend/internal/session"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

const (
	staffKey      = "integration-test-staff-signing-key-xyz"
	staffPassword = "console-correct-horse-9"
)

// clock is a settable wall clock shared by the service and the token signer.
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) Advance(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type harness struct {
	t     *testing.T
	srv   *httpserver.Server
	svc   *admin.Service
	pool  *pgxpool.Pool
	sms   *auth.RecordingSMSSender
	clock *clock
	check func(method, path string, rec *httptest.ResponseRecorder)
}

// TestEveryAdminRouteRejectsACustomerToken is the Day 39 "done when". It walks
// the real router, so a route added later without RequireStaff fails here.
func TestEveryAdminRouteRejectsACustomerToken(t *testing.T) {
	h := newHarness(t)

	phone := uniquePhone()
	customer := h.registerCustomer(phone)

	adminEmail := uniqueEmail("root")
	h.createStaff(adminEmail, admin.RoleAdmin)
	adminSecret := h.enrol(adminEmail)

	enrolChallenge := h.loginStep(uniqueStaff(h, admin.RoleSupport), admin.StageEnrol).ChallengeToken

	protected := 0
	for _, r := range h.srv.Engine().Routes() {
		if !strings.HasPrefix(r.Path, "/admin/") {
			continue
		}
		key := r.Method + " " + r.Path
		if _, public := admin.PublicRoutes[key]; public {
			continue
		}
		protected++
		path := regexp.MustCompile(`:[^/]+`).ReplaceAllString(r.Path, uuid.NewString())

		for name, bearer := range map[string]string{
			"no token":       "",
			"customer token": customer,
			"mfa challenge":  enrolChallenge,
			"garbage":        "not-a-jwt",
		} {
			rec := h.do(r.Method, path, bearer, map[string]any{})
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("%s with %s: status=%d body=%s", key, name, rec.Code, rec.Body.String())
			}
			if got := rec.Header().Get("Cache-Control"); got != "no-store" {
				t.Errorf("%s: Cache-Control=%q", key, got)
			}
		}

		// The same route opens for a staff session (or refuses on role, never
		// on identity). A fresh session each time: one of these routes is logout.
		rec := h.do(r.Method, path, h.signInEnrolled(adminEmail, adminSecret).AccessToken, map[string]any{})
		if rec.Code == http.StatusUnauthorized {
			t.Errorf("%s refused a valid staff session: %s", key, rec.Body.String())
		}
	}
	if protected < 3 {
		t.Fatalf("only %d protected admin routes found; is the admin handler mounted?", protected)
	}

	// The door is shut from both sides: a console token opens no customer route.
	staffToken := h.signInEnrolled(adminEmail, adminSecret).AccessToken
	for _, path := range []string{"/v1/me", "/v1/wallets", "/v1/me/sessions"} {
		rec := h.do(http.MethodGet, path, staffToken, nil)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("staff token on %s: status=%d body=%s", path, rec.Code, rec.Body.String())
		}
	}
	if rec := h.do(http.MethodGet, "/v1/me", customer, nil); rec.Code != http.StatusOK {
		t.Fatalf("customer token itself is broken: %d %s", rec.Code, rec.Body.String())
	}
}

func TestStaffSignInEnrolsTOTPAndCodesWorkOnce(t *testing.T) {
	h := newHarness(t)
	email := uniqueEmail("ops")
	h.createStaff(email, admin.RoleAdmin)

	// Wrong password and unknown email look the same.
	for _, body := range []map[string]string{
		{"email": email, "password": "not-the-password-1"},
		{"email": uniqueEmail("ghost"), "password": staffPassword},
	} {
		rec := h.do(http.MethodPost, "/admin/v1/auth/login", "", body)
		h.check(http.MethodPost, "/admin/v1/auth/login", rec)
		assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidCredentials)
	}

	// First sign-in: enrol.
	step := h.loginStep(email, admin.StageEnrol)
	if step.Enrolment == nil || !strings.HasPrefix(step.Enrolment.OtpauthURI, "otpauth://totp/") {
		t.Fatalf("enrolment missing: %+v", step)
	}
	secret := decodeSecret(t, step.Enrolment.Secret)

	// The enrol challenge cannot be used at the verify step.
	rec := h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": h.code(secret),
	})
	assertProblem(t, rec, http.StatusUnauthorized, admin.CodeChallengeInvalid)

	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/enrol", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": wrongCode(h.code(secret)),
	})
	h.check(http.MethodPost, "/admin/v1/auth/totp/enrol", rec)
	assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidTOTP)

	enrolCode := h.code(secret)
	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/enrol", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": enrolCode,
	})
	h.check(http.MethodPost, "/admin/v1/auth/totp/enrol", rec)
	sess := mustSession(t, rec)
	if sess.Staff.Role != admin.RoleAdmin || sess.TokenType != "Bearer" || sess.ExpiresIn != 1800 {
		t.Fatalf("session=%+v", sess)
	}

	// The same challenge cannot enrol twice.
	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/enrol", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": enrolCode,
	})
	assertProblem(t, rec, http.StatusConflict, admin.CodeTOTPEnrolled)

	rec = h.do(http.MethodGet, "/admin/v1/auth/me", sess.AccessToken, nil)
	h.check(http.MethodGet, "/admin/v1/auth/me", rec)
	var me admin.Profile
	mustJSON(t, rec, &me)
	if me.Email != email || !containsPerm(me.Permissions, admin.PermStaffManage) {
		t.Fatalf("me=%+v", me)
	}

	// Second sign-in: verify. The code already spent on enrolment is refused.
	step = h.loginStep(email, admin.StageVerify)
	if step.Enrolment != nil {
		t.Fatal("enrolment secret shown again after enrolment")
	}
	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": enrolCode,
	})
	h.check(http.MethodPost, "/admin/v1/auth/totp/verify", rec)
	assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidTOTP)

	h.clock.Advance(30 * time.Second)
	next := h.code(secret)
	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": next,
	})
	h.check(http.MethodPost, "/admin/v1/auth/totp/verify", rec)
	second := mustSession(t, rec)

	// And that code is now spent too.
	step = h.loginStep(email, admin.StageVerify)
	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": next,
	})
	assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidTOTP)

	// The challenge expires after five minutes.
	stale := h.loginStep(email, admin.StageVerify)
	h.clock.Advance(5*time.Minute + time.Second)
	rec = h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
		"challenge_token": stale.ChallengeToken, "code": h.code(secret),
	})
	assertProblem(t, rec, http.StatusUnauthorized, admin.CodeChallengeInvalid)

	// Logout ends that session only.
	rec = h.do(http.MethodPost, "/admin/v1/auth/logout", second.AccessToken, nil)
	h.check(http.MethodPost, "/admin/v1/auth/logout", rec)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("logout status=%d", rec.Code)
	}
	if rec := h.do(http.MethodGet, "/admin/v1/auth/me", second.AccessToken, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session still works: %d", rec.Code)
	}
	if rec := h.do(http.MethodGet, "/admin/v1/auth/me", sess.AccessToken, nil); rec.Code != http.StatusOK {
		t.Fatalf("other session was revoked too: %d", rec.Code)
	}

	// Sessions end at the TTL; there is no refresh.
	h.clock.Advance(31 * time.Minute)
	if rec := h.do(http.MethodGet, "/admin/v1/auth/me", sess.AccessToken, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expired session still works: %d", rec.Code)
	}

	var successes int
	if err := h.pool.QueryRow(context.Background(), `
		SELECT count(*) FROM audit_logs
		WHERE actor_staff_id = $1 AND actor_kind = 'staff' AND actor_user_id IS NULL
		  AND action = $2
	`, me.ID, admin.ActionStaffLoginSuccess).Scan(&successes); err != nil {
		t.Fatal(err)
	}
	if successes != 2 {
		t.Fatalf("staff login audit rows=%d want 2", successes)
	}
}

func TestRolesOnlyDoTheirOwnJob(t *testing.T) {
	h := newHarness(t)
	sessions := map[admin.Role]string{}
	for _, role := range admin.Roles() {
		sessions[role] = h.signIn(uniqueStaff(h, role)).AccessToken
	}
	for role, token := range sessions {
		rec := h.do(http.MethodGet, "/admin/v1/staff", token, nil)
		h.check(http.MethodGet, "/admin/v1/staff", rec)
		if role == admin.RoleAdmin {
			if rec.Code != http.StatusOK {
				t.Fatalf("admin staff list: %d %s", rec.Code, rec.Body.String())
			}
			continue
		}
		assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)
	}

	// A role change applies on the next request, not when the token expires.
	support := sessions[admin.RoleSupport]
	rec := h.do(http.MethodGet, "/admin/v1/auth/me", support, nil)
	var me admin.Profile
	mustJSON(t, rec, &me)
	if _, err := h.pool.Exec(context.Background(), `UPDATE staff_users SET role = 'admin' WHERE id = $1`, me.ID); err != nil {
		t.Fatal(err)
	}
	if rec := h.do(http.MethodGet, "/admin/v1/staff", support, nil); rec.Code != http.StatusOK {
		t.Fatalf("promoted staff still refused: %d", rec.Code)
	}
	if _, err := h.pool.Exec(context.Background(), `UPDATE staff_users SET status = 'disabled' WHERE id = $1`, me.ID); err != nil {
		t.Fatal(err)
	}
	if rec := h.do(http.MethodGet, "/admin/v1/auth/me", support, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("disabled staff still signed in: %d", rec.Code)
	}
}

func TestRepeatedFailuresLockTheAccount(t *testing.T) {
	h := newHarness(t)
	email := uniqueStaff(h, admin.RoleFinance)
	secret := h.enrol(email)

	// Wrong TOTP codes count toward the same lock as wrong passwords.
	for i := 0; i < 3; i++ {
		step := h.loginStep(email, admin.StageVerify)
		rec := h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
			"challenge_token": step.ChallengeToken, "code": wrongCode(h.code(secret)),
		})
		assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidTOTP)
	}
	for i := 0; i < 2; i++ {
		rec := h.do(http.MethodPost, "/admin/v1/auth/login", "", map[string]string{"email": email, "password": "wrong-password-123"})
		assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidCredentials)
	}

	// Locked: the right password learns about the lock, a wrong one does not.
	rec := h.do(http.MethodPost, "/admin/v1/auth/login", "", map[string]string{"email": email, "password": staffPassword})
	h.check(http.MethodPost, "/admin/v1/auth/login", rec)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeStaffLocked)
	var p struct {
		LockedUntil *time.Time `json:"locked_until"`
	}
	mustJSON(t, rec, &p)
	if p.LockedUntil == nil || !p.LockedUntil.After(h.clock.Now()) {
		t.Fatalf("locked_until=%v", p.LockedUntil)
	}
	rec = h.do(http.MethodPost, "/admin/v1/auth/login", "", map[string]string{"email": email, "password": "wrong-password-123"})
	assertProblem(t, rec, http.StatusUnauthorized, admin.CodeInvalidCredentials)

	h.clock.Advance(16 * time.Minute)
	h.signInEnrolled(email, secret)
}

func TestCreateFirstAdminRunsOnce(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	// The shared test database may hold admins from other tests.
	if _, err := h.pool.Exec(ctx, `UPDATE staff_users SET status = 'disabled' WHERE role = 'admin'`); err != nil {
		t.Fatal(err)
	}

	in := admin.CreateInput{Email: uniqueEmail("first"), DisplayName: "First Admin", Password: staffPassword}
	results := make(chan error, 4)
	for i := 0; i < 4; i++ {
		go func(i int) {
			c := in
			c.Email = fmt.Sprintf("%d-%s", i, in.Email)
			_, err := h.svc.CreateFirstAdmin(ctx, c)
			results <- err
		}(i)
	}
	created := 0
	for i := 0; i < 4; i++ {
		err := <-results
		switch {
		case err == nil:
			created++
		case errors.Is(err, admin.ErrAdminExists):
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if created != 1 {
		t.Fatalf("racing bootstrap created %d admins", created)
	}

	weak := admin.CreateInput{Email: uniqueEmail("weak"), DisplayName: "Weak", Password: "short", Role: admin.RoleSupport}
	if _, err := h.svc.CreateStaff(ctx, weak); err == nil {
		t.Fatal("weak staff password accepted")
	}
	bad := admin.CreateInput{Email: uniqueEmail("bad"), DisplayName: "Bad", Password: staffPassword, Role: "root"}
	if _, err := h.svc.CreateStaff(ctx, bad); err == nil {
		t.Fatal("unknown role accepted")
	}

	// Emails are case-insensitive: the winner's address in capitals is a duplicate.
	var winner string
	if err := h.pool.QueryRow(ctx, `
		SELECT email FROM staff_users WHERE role = 'admin' AND status = 'active'
	`).Scan(&winner); err != nil {
		t.Fatal(err)
	}
	dup := admin.CreateInput{Email: strings.ToUpper(winner), DisplayName: "Dup", Password: staffPassword, Role: admin.RoleSupport}
	_, err := h.svc.CreateStaff(ctx, dup)
	var he *httpx.Error
	if !errors.As(err, &he) || he.Code != admin.CodeStaffExists {
		t.Fatalf("duplicate email: %v", err)
	}
}

// --- harness ---

func newHarness(t *testing.T) *harness {
	t.Helper()
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	clk := &clock{t: time.Now().UTC().Truncate(time.Second)}

	users := user.NewRepository(pool)
	audits := audit.NewRecorder(pool)
	tokens, err := auth.NewTokenSigner(loadPEM(t), "dev-1", 15*time.Minute, nil)
	if err != nil {
		t.Fatal(err)
	}
	wallets := wallet.NewService(pool)
	sms := &auth.RecordingSMSSender{}
	authSvc := auth.NewService(auth.ServiceDeps{
		Users: users, Sessions: session.NewRepository(pool), Tokens: tokens, Audit: audits,
		Pins: pin.New(pin.Deps{Users: users, Audit: audits, Match: auth.VerifyPIN, Log: log}),
		Pool: pool, Wallets: wallets, Limits: limit.NewService(pool), SMS: sms, Log: log,
		RefreshTTL: 30 * 24 * time.Hour,
	})
	authHandler := auth.NewHandler(authSvc, ratelimit.NewMemory(ratelimit.Config{Burst: 1000, Window: time.Minute}))
	walletHandler := wallet.NewHandler(wallets, authHandler.RequireAccess(), auth.UserIDFromContext)

	drift := &integrity.DriftRunner{Pool: pool, Log: log}
	svc, err := admin.NewService(pool, audits, admin.Config{
		SigningKey: staffKey,
		TOTPKey:    "integration-test-totp-key",
		AccessTTL:  30 * time.Minute,
		Now:        clk.Now,
		Log:        log,
		Checks: map[string]admin.Check{
			integrity.KindDrift: func(ctx context.Context) (uuid.UUID, error) {
				r, err := drift.Run(ctx)
				return r.ReportID, err
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	adminHandler := admin.NewHandler(svc, ratelimit.NewMemory(ratelimit.Config{Burst: 1000, Window: time.Minute}))

	srv := httpserver.New(config.Config{AppEnv: "test", HTTPAddr: ":0"}, pool, log, httpserver.Options{
		Auth:    authHandler,
		Wallets: walletHandler,
		Admin:   adminHandler,
	})
	return &harness{t: t, srv: srv, svc: svc, pool: pool, sms: sms, clock: clk, check: adminContract(t)}
}

func adminContract(t *testing.T) func(method, path string, rec *httptest.ResponseRecorder) {
	t.Helper()
	ctx := context.Background()
	doc, err := openapi.LoadAdmin(ctx)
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

func (h *harness) createStaff(email string, role admin.Role) {
	h.t.Helper()
	if _, err := h.svc.CreateStaff(context.Background(), admin.CreateInput{
		Email: email, DisplayName: "Test " + string(role), Password: staffPassword, Role: role,
	}); err != nil {
		h.t.Fatalf("create staff: %v", err)
	}
}

func uniqueStaff(h *harness, role admin.Role) string {
	email := uniqueEmail(string(role))
	h.createStaff(email, role)
	return email
}

func (h *harness) loginStep(email, want string) admin.LoginStep {
	h.t.Helper()
	rec := h.do(http.MethodPost, "/admin/v1/auth/login", "", map[string]string{"email": email, "password": staffPassword})
	h.check(http.MethodPost, "/admin/v1/auth/login", rec)
	if rec.Code != http.StatusOK {
		h.t.Fatalf("login status=%d body=%s", rec.Code, rec.Body.String())
	}
	var step admin.LoginStep
	mustJSON(h.t, rec, &step)
	if step.Next != want {
		h.t.Fatalf("next=%q want %q", step.Next, want)
	}
	return step
}

// enrol finishes the first sign-in and returns the authenticator secret.
func (h *harness) enrol(email string) []byte {
	h.t.Helper()
	step := h.loginStep(email, admin.StageEnrol)
	secret := decodeSecret(h.t, step.Enrolment.Secret)
	rec := h.do(http.MethodPost, "/admin/v1/auth/totp/enrol", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": h.code(secret),
	})
	mustSession(h.t, rec)
	h.clock.Advance(30 * time.Second)
	return secret
}

func (h *harness) signIn(email string) admin.Session {
	h.t.Helper()
	return h.signInEnrolled(email, h.enrol(email))
}

func (h *harness) signInEnrolled(email string, secret []byte) admin.Session {
	h.t.Helper()
	step := h.loginStep(email, admin.StageVerify)
	rec := h.do(http.MethodPost, "/admin/v1/auth/totp/verify", "", map[string]string{
		"challenge_token": step.ChallengeToken, "code": h.code(secret),
	})
	s := mustSession(h.t, rec)
	h.clock.Advance(30 * time.Second)
	return s
}

func (h *harness) code(secret []byte) string {
	return admin.TOTPCode(secret, admin.TOTPStep(h.clock.Now()))
}

func (h *harness) registerCustomer(phone string) string {
	h.t.Helper()
	rec := h.do(http.MethodPost, "/v1/auth/register", "", map[string]string{
		"phone": phone, "password": "correct-horse-1", "display_name": "Customer",
	})
	if rec.Code != http.StatusCreated {
		h.t.Fatalf("register status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = h.do(http.MethodPost, "/v1/auth/verify-phone", "", map[string]string{"phone": phone, "code": h.sms.LastCode})
	if rec.Code != http.StatusOK {
		h.t.Fatalf("verify status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = h.do(http.MethodPost, "/v1/auth/login", "", map[string]string{"phone": phone, "password": "correct-horse-1"})
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	mustJSON(h.t, rec, &tok)
	if tok.AccessToken == "" {
		h.t.Fatalf("customer login: %s", rec.Body.String())
	}
	return tok.AccessToken
}

func (h *harness) do(method, path, bearer string, body any) *httptest.ResponseRecorder {
	h.t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			h.t.Fatal(err)
		}
		reader = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		if strings.HasPrefix(bearer, "Bearer ") {
			req.Header.Set("Authorization", bearer)
		} else {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
	}
	rec := httptest.NewRecorder()
	h.srv.Engine().ServeHTTP(rec, req)
	return rec
}

func mustSession(t *testing.T, rec *httptest.ResponseRecorder) admin.Session {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("session status=%d body=%s", rec.Code, rec.Body.String())
	}
	var s admin.Session
	mustJSON(t, rec, &s)
	if s.AccessToken == "" {
		t.Fatalf("no access token: %s", rec.Body.String())
	}
	return s
}

func mustJSON(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
}

func assertProblem(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status=%d want %d body=%s", rec.Code, status, rec.Body.String())
	}
	var p struct {
		Code string `json:"code"`
	}
	mustJSON(t, rec, &p)
	if p.Code != code {
		t.Fatalf("code=%q want %q body=%s", p.Code, code, rec.Body.String())
	}
}

func decodeSecret(t *testing.T, s string) []byte {
	t.Helper()
	b, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// wrongCode differs from good in every digit, so it is never the current code.
func wrongCode(good string) string {
	out := []byte(good)
	for i := range out {
		out[i] = '0' + (out[i]-'0'+5)%10
	}
	return string(out)
}

func containsPerm(ps []admin.Permission, want admin.Permission) bool {
	for _, p := range ps {
		if p == want {
			return true
		}
	}
	return false
}

func uniqueEmail(prefix string) string {
	return fmt.Sprintf("%s-%s@staff.twofold.test", prefix, strings.ToLower(uuid.NewString()[:8]))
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
