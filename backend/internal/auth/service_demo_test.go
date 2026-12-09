package auth_test

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"testing"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/demo"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpserver"
	"github.com/hosama-adem/twofold/backend/internal/platform/ratelimit"
	"github.com/hosama-adem/twofold/backend/internal/session"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

func TestDemoOTPAndWelcomeBalance(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	users := user.NewRepository(pool)
	sessions := session.NewRepository(pool)
	audits := audit.NewRecorder(pool)
	wallets := wallet.NewService(pool)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	tokens, err := auth.NewTokenSigner(loadFixturePEM(t), "dev-1", 15*time.Minute, nil)
	if err != nil {
		t.Fatal(err)
	}
	sms := &auth.RecordingSMSSender{}
	svc := auth.NewService(auth.ServiceDeps{
		Users:      users,
		Sessions:   sessions,
		Tokens:     tokens,
		Audit:      audits,
		Pool:       pool,
		Wallets:    wallets,
		SMS:        sms,
		Log:        log,
		RefreshTTL: 30 * 24 * time.Hour,
		DemoOTP:    demo.PublishedOTP,
		Welcome:    demo.Welcome{AmountMinor: demo.WelcomeMinor},
	})
	h := auth.NewHandler(svc, ratelimit.NewMemory(ratelimit.Config{Burst: 100, Window: time.Minute}))
	srv := httpserver.New(config.Config{AppEnv: "demo", HTTPAddr: ":0"}, pool, log, httpserver.Options{Auth: h})

	phone := uniquePhone()
	rec := postJSON(t, srv, "/v1/auth/register", map[string]string{
		"phone": phone, "password": "correct-horse-1", "display_name": "Visitor",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("register status=%d body=%s", rec.Code, rec.Body.String())
	}
	if sms.LastCode != demo.PublishedOTP {
		t.Fatalf("issued %q, want %s", sms.LastCode, demo.PublishedOTP)
	}
	if bytes.Contains(rec.Body.Bytes(), []byte(demo.PublishedOTP)) {
		t.Fatal("demo OTP leaked in the register response")
	}

	wrong := postJSON(t, srv, "/v1/auth/verify-phone", map[string]string{"phone": phone, "code": "000000"})
	if wrong.Code != http.StatusUnprocessableEntity {
		t.Fatalf("wrong code status=%d body=%s", wrong.Code, wrong.Body.String())
	}

	ok := postJSON(t, srv, "/v1/auth/verify-phone", map[string]string{"phone": phone, "code": demo.PublishedOTP})
	if ok.Code != http.StatusOK {
		t.Fatalf("verify status=%d body=%s", ok.Code, ok.Body.String())
	}

	var balance int64
	if err := pool.QueryRow(context.Background(), `
		SELECT a.balance_minor
		FROM accounts a
		JOIN users u ON u.id = a.owner_user_id
		WHERE u.phone_e164 = $1
	`, phone).Scan(&balance); err != nil {
		t.Fatal(err)
	}
	if balance != demo.WelcomeMinor {
		t.Fatalf("balance = %d, want welcome %d", balance, demo.WelcomeMinor)
	}
}
