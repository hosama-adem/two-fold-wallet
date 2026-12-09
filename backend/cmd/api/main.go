package main

import (
	"context"
	"log/slog"
	"net/http"
	_ "net/http/pprof"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/admin"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/demo"
	"github.com/hosama-adem/twofold/backend/internal/funding"
	"github.com/hosama-adem/twofold/backend/internal/history"
	"github.com/hosama-adem/twofold/backend/internal/idempotency"
	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/kyc"
	"github.com/hosama-adem/twofold/backend/internal/limit"
	"github.com/hosama-adem/twofold/backend/internal/merchant"
	"github.com/hosama-adem/twofold/backend/internal/moneyrequest"
	"github.com/hosama-adem/twofold/backend/internal/notification"
	"github.com/hosama-adem/twofold/backend/internal/pin"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/database"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpserver"
	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
	"github.com/hosama-adem/twofold/backend/internal/platform/ratelimit"
	"github.com/hosama-adem/twofold/backend/internal/platform/telemetry"
	"github.com/hosama-adem/twofold/backend/internal/provider"
	"github.com/hosama-adem/twofold/backend/internal/risk"
	"github.com/hosama-adem/twofold/backend/internal/session"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

func main() {
	os.Exit(run())
}

func run() int {
	log := telemetry.WrapLogger(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))
	slog.SetDefault(log)

	cfg, err := config.Load()
	if err != nil {
		log.Error("config", "error", err)
		return 1
	}

	tokens, err := auth.NewTokenSigner([]byte(cfg.JWTSigningKey), cfg.JWTKid, cfg.AccessTokenTTL, nil)
	if err != nil {
		log.Error("jwt", "error", err)
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	stopTraces := telemetry.Start(ctx, telemetry.Options{
		ServiceName: telemetry.ServiceAPI,
		Endpoint:    cfg.OTLPEndpoint,
		Log:         log,
	})
	defer func() {
		if err := stopTraces(context.Background()); err != nil {
			log.Error("telemetry shutdown", "error", err)
		}
	}()

	pool, err := database.NewPool(ctx, cfg)
	if err != nil {
		log.Error("database", "error", err)
		return 1
	}
	defer pool.Close()
	metrics.RegisterCollectors(pool)

	users := user.NewRepository(pool)
	sessions := session.NewRepository(pool)
	audits := audit.NewRecorder(pool)
	wallets := wallet.NewService(pool)
	pins := pin.New(pin.Deps{
		Users: users,
		Audit: audits,
		Match: auth.VerifyPIN,
		Log:   log,
	})
	limiter := ratelimit.NewMemory(ratelimit.Config{
		Burst:  cfg.AuthRateLimitBurst,
		Window: cfg.AuthRateLimitWindow,
	})

	limits := limit.NewService(pool)
	var welcome auth.WelcomeFunder
	if cfg.DemoWelcomeMinor > 0 {
		welcome = demo.Welcome{AmountMinor: cfg.DemoWelcomeMinor}
		log.Info("demo mode", "otp", cfg.DemoOTP, "welcome_minor", cfg.DemoWelcomeMinor)
	}
	authSvc := auth.NewService(auth.ServiceDeps{
		Users:      users,
		Sessions:   sessions,
		Tokens:     tokens,
		Audit:      audits,
		Pins:       pins,
		Pool:       pool,
		Wallets:    wallets,
		Limits:     limits,
		SMS:        auth.LogSMSSender{Log: log},
		Log:        log,
		RefreshTTL: cfg.RefreshTokenTTL,
		DemoOTP:    cfg.DemoOTP,
		Welcome:    welcome,
	})
	authHandler := auth.NewHandler(authSvc, limiter)
	walletHandler := wallet.NewHandler(wallets, authHandler.RequireAccess(), auth.UserIDFromContext)
	idemStore := idempotency.NewStore(pool)
	riskEngine := risk.NewService(pool, risk.DefaultConfig()).WithLog(log)
	transfers := transfer.NewService(pool).WithRisk(riskEngine)
	transferHandler := transfer.NewHandler(
		transfers,
		pins,
		authHandler.RequireAccess(),
		idempotency.Middleware(idemStore, auth.UserIDFromContext),
		auth.UserIDFromContext,
	)
	kycHandler := kyc.NewHandler(
		kyc.NewService(pool),
		authHandler.RequireAccess(),
		auth.UserIDFromContext,
	)
	historyHandler := history.NewHandler(
		history.NewService(pool),
		authHandler.RequireAccess(),
		auth.UserIDFromContext,
	)
	moneyRequestHandler := moneyrequest.NewHandler(
		moneyrequest.NewService(pool, transfers),
		pins,
		authHandler.RequireAccess(),
		idempotency.Middleware(idemStore, auth.UserIDFromContext),
		auth.UserIDFromContext,
	)
	merchantHandler := merchant.NewHandler(
		merchant.NewService(pool, transfers),
		pins,
		authHandler.RequireAccess(),
		idempotency.Middleware(idemStore, auth.UserIDFromContext),
		auth.UserIDFromContext,
	)
	notificationHandler := notification.NewHandler(
		notification.NewService(pool),
		authHandler.RequireAccess(),
		auth.UserIDFromContext,
	)

	var fundingHandler *funding.Handler
	rail, railErr := provider.NewClient(provider.ClientConfig{
		Name:       cfg.ProviderName,
		BaseURL:    cfg.ProviderBaseURL,
		HMACSecret: cfg.ProviderHMACSecret,
	})
	box, boxErr := funding.NewSecretBox(cfg.PayoutEncryptionKey)
	if boxErr != nil {
		log.Warn("payout encryption disabled", "error", boxErr)
	}
	if railErr != nil {
		log.Warn("provider client disabled", "error", railErr)
	} else {
		fundingHandler = funding.NewHandler(
			funding.NewService(pool, rail, audits, box, log),
			pins,
			authHandler.RequireAccess(),
			idempotency.Middleware(idemStore, auth.UserIDFromContext),
			auth.UserIDFromContext,
		)
	}

	// The same runners the worker schedules, so a console run writes the same
	// report the nightly job would.
	drift := &integrity.DriftRunner{Pool: pool, Log: log, Now: time.Now}
	checks := map[string]admin.Check{
		integrity.KindDrift: func(ctx context.Context) (uuid.UUID, error) {
			r, err := drift.Run(ctx)
			return r.ReportID, err
		},
	}
	if railErr == nil {
		settlement := &integrity.SettlementRunner{
			Pool:     pool,
			Source:   integrity.ClientSettlementSource{Client: rail},
			Provider: cfg.ProviderName,
			Log:      log,
			Now:      time.Now,
		}
		checks[integrity.KindSettlement] = func(ctx context.Context) (uuid.UUID, error) {
			r, err := settlement.Run(ctx)
			return r.ReportID, err
		}
	}

	staffSvc, err := admin.NewService(pool, audits, admin.Config{
		SigningKey: cfg.StaffJWTSigningKey,
		TOTPKey:    cfg.StaffTOTPKey,
		AccessTTL:  cfg.StaffAccessTTL,
		Log:        log,
		Checks:     checks,
	})
	if err != nil {
		log.Error("staff auth", "error", err)
		return 1
	}
	// Console sign-in gets its own bucket, so customer traffic cannot spend it.
	adminHandler := admin.NewHandler(staffSvc, ratelimit.NewMemory(ratelimit.Config{
		Burst:  cfg.AuthRateLimitBurst,
		Window: cfg.AuthRateLimitWindow,
	}))

	if cfg.PprofAddr != "" {
		go func() {
			log.Info("pprof listening", "addr", cfg.PprofAddr)
			if err := http.ListenAndServe(cfg.PprofAddr, nil); err != nil {
				log.Error("pprof", "error", err)
			}
		}()
	}

	srv := httpserver.New(cfg, pool, log, httpserver.Options{
		Auth:          authHandler,
		Wallets:       walletHandler,
		Transfers:     transferHandler,
		KYC:           kycHandler,
		History:       historyHandler,
		MoneyRequests: moneyRequestHandler,
		Merchants:     merchantHandler,
		Funding:       fundingHandler,
		Notifications: notificationHandler,
		Admin:         adminHandler,
	})
	if err := srv.Run(ctx); err != nil {
		log.Error("server", "error", err)
		return 1
	}

	log.Info("shutdown complete")
	return 0
}
