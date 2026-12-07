package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// Config is process-wide configuration loaded from the environment.
type Config struct {
	AppEnv             string
	HTTPAddr           string
	DatabaseURL        string
	JWTSigningKey      string
	JWTKid             string
	StaffJWTSigningKey string
	// StaffTOTPKey seals staff TOTP secrets at rest. StaffAccessTTL is the
	// console session; there is no staff refresh token.
	StaffTOTPKey        string
	StaffAccessTTL      time.Duration
	AccessTokenTTL      time.Duration
	RefreshTokenTTL     time.Duration
	AuthRateLimitBurst  int
	AuthRateLimitWindow time.Duration
	ShutdownTimeout     time.Duration
	DBMaxConns          int32
	DBMinConns          int32
	// Provider rail (Day 22/23). Empty BaseURL disables top-up initiation in API.
	ProviderBaseURL    string
	ProviderHMACSecret string
	ProviderName       string
	// PayoutEncryptionKey is 32 raw bytes or standard base64 of 32 bytes (AES-GCM).
	PayoutEncryptionKey string
	// OTLPEndpoint is the OTLP HTTP base URL (http://127.0.0.1:4318). Empty
	// keeps spans in-process so logs still get a trace id.
	OTLPEndpoint string
	// MetricsAddr is where the worker serves Prometheus. The API serves
	// /metrics on HTTPAddr.
	MetricsAddr string
	// PprofAddr serves net/http/pprof when set (for example :6060).
	// Empty leaves the debugger off, including in production.
	PprofAddr string
}

// Load reads configuration from the environment.
// An optional .env file is loaded when present (local development).
func Load() (Config, error) {
	// Prefer process env (Makefile exports .env). Fall back to common local paths.
	_ = godotenv.Load()
	_ = godotenv.Load(".env")
	_ = godotenv.Load("../.env")

	cfg := Config{
		AppEnv:              getenv("APP_ENV", "development"),
		HTTPAddr:            getenv("HTTP_ADDR", ":8080"),
		DatabaseURL:         os.Getenv("DATABASE_URL"),
		JWTSigningKey:       normalizePEM(os.Getenv("JWT_SIGNING_KEY")),
		JWTKid:              getenv("JWT_KID", "dev-1"),
		StaffJWTSigningKey:  os.Getenv("STAFF_JWT_SIGNING_KEY"),
		StaffTOTPKey:        getenv("STAFF_TOTP_ENCRYPTION_KEY", "dev-only-change-me-staff-totp-encryption-key"),
		StaffAccessTTL:      durationEnv("STAFF_ACCESS_TOKEN_TTL", 30*time.Minute),
		AccessTokenTTL:      durationEnv("ACCESS_TOKEN_TTL", 15*time.Minute),
		RefreshTokenTTL:     durationEnv("REFRESH_TOKEN_TTL", 30*24*time.Hour),
		AuthRateLimitBurst:  int(int32Env("AUTH_RATE_LIMIT_BURST", 5)),
		AuthRateLimitWindow: durationEnv("AUTH_RATE_LIMIT_WINDOW", time.Minute),
		ShutdownTimeout:     durationEnv("SHUTDOWN_TIMEOUT", 10*time.Second),
		DBMaxConns:          int32Env("DB_MAX_CONNS", 10),
		DBMinConns:          int32Env("DB_MIN_CONNS", 1),
		ProviderBaseURL:     getenv("PROVIDER_BASE_URL", "http://127.0.0.1:8091"),
		ProviderHMACSecret:  getenv("SIMULATOR_HMAC_SECRET", getenv("PROVIDER_HMAC_SECRET", "dev-simulator-hmac-secret")),
		ProviderName:        getenv("PROVIDER_NAME", "simulator"),
		PayoutEncryptionKey: getenv("PAYOUT_ENCRYPTION_KEY", "twofold-dev-payout-key-32bytes!!"),
		OTLPEndpoint:        getenv("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		MetricsAddr:         getenv("METRICS_ADDR", ":9092"),
		PprofAddr:           getenv("PPROF_ADDR", ""),
	}

	if cfg.DatabaseURL == "" {
		return Config{}, fmt.Errorf("DATABASE_URL is required")
	}
	if cfg.JWTSigningKey == "" {
		return Config{}, fmt.Errorf("JWT_SIGNING_KEY is required")
	}
	if cfg.StaffJWTSigningKey == "" {
		return Config{}, fmt.Errorf("STAFF_JWT_SIGNING_KEY is required")
	}
	if err := rejectSandboxSecrets(cfg); err != nil {
		return Config{}, err
	}

	return cfg, nil
}

// rejectSandboxSecrets refuses the well-known local defaults once APP_ENV is
// production. Development keeps them so `./dev.sh up` still boots.
func rejectSandboxSecrets(cfg Config) error {
	if cfg.AppEnv != "production" {
		return nil
	}
	if strings.HasPrefix(cfg.StaffTOTPKey, "dev-only-") || cfg.StaffTOTPKey == "" {
		return fmt.Errorf("STAFF_TOTP_ENCRYPTION_KEY must be set in production")
	}
	if cfg.ProviderHMACSecret == "" || cfg.ProviderHMACSecret == "dev-simulator-hmac-secret" {
		return fmt.Errorf("PROVIDER_HMAC_SECRET must be set in production")
	}
	if cfg.PayoutEncryptionKey == "" || cfg.PayoutEncryptionKey == "twofold-dev-payout-key-32bytes!!" {
		return fmt.Errorf("PAYOUT_ENCRYPTION_KEY must be set in production")
	}
	return nil
}

// normalizePEM turns env-friendly PEM blobs into parseable PEM text.
// Supports quoted values and literal "\n" sequences from single-line .env entries.
func normalizePEM(raw string) string {
	s := strings.TrimSpace(raw)
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') {
			s = s[1 : len(s)-1]
		}
	}
	s = strings.ReplaceAll(s, `\n`, "\n")
	return strings.TrimSpace(s)
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func durationEnv(key string, fallback time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return fallback
	}
	return d
}

func int32Env(key string, fallback int32) int32 {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return int32(n)
}
