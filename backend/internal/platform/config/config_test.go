package config_test

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/platform/config"
)

func testPEM(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	path := filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", "auth", "testdata", "jwt_ed25519.pem"))
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestLoadRequiresDatabaseURL(t *testing.T) {
	t.Setenv("DATABASE_URL", "")
	t.Setenv("JWT_SIGNING_KEY", testPEM(t))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")

	if _, err := config.Load(); err == nil {
		t.Fatal("expected error when DATABASE_URL is empty")
	}
}

func TestLoadOK(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://twofold:twofold@localhost:5432/twofold?sslmode=disable")
	t.Setenv("JWT_SIGNING_KEY", strings.ReplaceAll(testPEM(t), "\n", `\n`))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")
	t.Setenv("HTTP_ADDR", ":9090")
	t.Setenv("JWT_KID", "test-kid")
	t.Setenv("ACCESS_TOKEN_TTL", "10m")
	t.Setenv("REFRESH_TOKEN_TTL", "48h")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.HTTPAddr != ":9090" {
		t.Fatalf("HTTPAddr = %q", cfg.HTTPAddr)
	}
	if cfg.JWTKid != "test-kid" {
		t.Fatalf("JWTKid = %q", cfg.JWTKid)
	}
	if cfg.AccessTokenTTL != 10*time.Minute {
		t.Fatalf("AccessTokenTTL = %v", cfg.AccessTokenTTL)
	}
	if cfg.RefreshTokenTTL != 48*time.Hour {
		t.Fatalf("RefreshTokenTTL = %v", cfg.RefreshTokenTTL)
	}
	if !strings.Contains(cfg.JWTSigningKey, "BEGIN PRIVATE KEY") {
		t.Fatalf("JWTSigningKey not normalized PEM: %q", cfg.JWTSigningKey[:40])
	}
}

func TestLoadObservabilityDefaults(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://twofold:twofold@localhost:5432/twofold?sslmode=disable")
	t.Setenv("JWT_SIGNING_KEY", testPEM(t))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:4318")
	t.Setenv("METRICS_ADDR", ":9092")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.OTLPEndpoint != "http://127.0.0.1:4318" {
		t.Fatalf("OTLPEndpoint = %q", cfg.OTLPEndpoint)
	}
	if cfg.MetricsAddr != ":9092" {
		t.Fatalf("MetricsAddr = %q", cfg.MetricsAddr)
	}
}

func TestLoadProductionRejectsSandboxSecrets(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("DEMO_OTP", "")
	t.Setenv("DEMO_WELCOME_MINOR", "")
	t.Setenv("DATABASE_URL", "postgres://twofold:twofold@localhost:5432/twofold?sslmode=disable")
	t.Setenv("JWT_SIGNING_KEY", testPEM(t))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")
	t.Setenv("STAFF_TOTP_ENCRYPTION_KEY", "dev-only-change-me-staff-totp-encryption-key")
	t.Setenv("SIMULATOR_HMAC_SECRET", "dev-simulator-hmac-secret")
	t.Setenv("PAYOUT_ENCRYPTION_KEY", "twofold-dev-payout-key-32bytes!!")

	_, err := config.Load()
	if err == nil {
		t.Fatal("expected production to refuse sandbox secrets")
	}
	if !strings.Contains(err.Error(), "STAFF_TOTP_ENCRYPTION_KEY") {
		t.Fatalf("error = %v", err)
	}
}

func TestLoadDemoPublishesOTPAndWelcome(t *testing.T) {
	t.Setenv("APP_ENV", "demo")
	t.Setenv("DATABASE_URL", "postgres://twofold:twofold@localhost:5432/twofold?sslmode=disable")
	t.Setenv("JWT_SIGNING_KEY", testPEM(t))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")
	t.Setenv("DEMO_OTP", "")
	t.Setenv("DEMO_WELCOME_MINOR", "")
	t.Setenv("AUTH_RATE_LIMIT_BURST", "")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DemoOTP != "424242" {
		t.Fatalf("DemoOTP = %q", cfg.DemoOTP)
	}
	if cfg.DemoWelcomeMinor != 50_000 {
		t.Fatalf("DemoWelcomeMinor = %d", cfg.DemoWelcomeMinor)
	}
	if cfg.AuthRateLimitBurst != 30 {
		t.Fatalf("burst = %d, want the demo default", cfg.AuthRateLimitBurst)
	}
}

func TestLoadProductionRefusesDemoOTP(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://twofold:twofold@localhost:5432/twofold?sslmode=require")
	t.Setenv("JWT_SIGNING_KEY", testPEM(t))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")
	t.Setenv("STAFF_TOTP_ENCRYPTION_KEY", "production-totp-key")
	t.Setenv("SIMULATOR_HMAC_SECRET", "production-hmac-secret")
	t.Setenv("PROVIDER_HMAC_SECRET", "production-hmac-secret")
	t.Setenv("PAYOUT_ENCRYPTION_KEY", "production-payout-key-32bytes!!!!")
	t.Setenv("DEMO_OTP", "424242")

	_, err := config.Load()
	if err == nil || !strings.Contains(err.Error(), "DEMO_OTP") {
		t.Fatalf("error = %v", err)
	}
}

func TestLoadProductionAcceptsReplacedSecrets(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("DEMO_OTP", "")
	t.Setenv("DEMO_WELCOME_MINOR", "")
	t.Setenv("DATABASE_URL", "postgres://twofold:twofold@localhost:5432/twofold?sslmode=require")
	t.Setenv("JWT_SIGNING_KEY", testPEM(t))
	t.Setenv("STAFF_JWT_SIGNING_KEY", "staff-key")
	t.Setenv("STAFF_TOTP_ENCRYPTION_KEY", "production-totp-key")
	t.Setenv("SIMULATOR_HMAC_SECRET", "production-hmac-secret")
	t.Setenv("PROVIDER_HMAC_SECRET", "production-hmac-secret")
	t.Setenv("PAYOUT_ENCRYPTION_KEY", "production-payout-key-32bytes!!!!")

	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ProviderHMACSecret != "production-hmac-secret" {
		t.Fatalf("ProviderHMACSecret = %q", cfg.ProviderHMACSecret)
	}
}
