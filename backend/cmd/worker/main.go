package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivertype"

	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/funding"
	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/moneyrequest"
	"github.com/hosama-adem/twofold/backend/internal/notification"
	"github.com/hosama-adem/twofold/backend/internal/outbox"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/database"
	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
	"github.com/hosama-adem/twofold/backend/internal/platform/telemetry"
	"github.com/hosama-adem/twofold/backend/internal/provider"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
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

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	stopTraces := telemetry.Start(ctx, telemetry.Options{
		ServiceName: telemetry.ServiceWorker,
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
	metricsSrv := metrics.Listen(cfg.MetricsAddr, log)
	defer func() {
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := metricsSrv.Shutdown(shutCtx); err != nil {
			log.Error("metrics shutdown", "error", err)
		}
	}()

	if err := outbox.MigrateRiver(ctx, pool); err != nil {
		log.Error("river migrate", "error", err)
		return 1
	}

	publisher := outbox.NewRiverPublisher()
	dispatcher := outbox.NewDispatcher(pool, publisher, log)

	transfers := transfer.NewService(pool)
	requests := moneyrequest.NewService(pool, transfers)

	var pollStale func(context.Context) (int, error)
	var settlementSource integrity.ReportSource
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
		log.Warn("provider client disabled; top-up poll and settlement skipped", "error", railErr)
	} else {
		fundingSvc := funding.NewService(pool, rail, audit.NewRecorder(pool), box, log)
		pollStale = fundingSvc.PollStale
		settlementSource = integrity.ClientSettlementSource{Client: rail}
	}

	notifyConsumer := notification.NewConsumer(pool, notification.LogSender{Log: log}, log)

	drift := &integrity.DriftRunner{Pool: pool, Log: log, Now: time.Now}
	settlement := &integrity.SettlementRunner{
		Pool:     pool,
		Source:   settlementSource,
		Provider: cfg.ProviderName,
		Log:      log,
		Now:      time.Now,
	}

	workers := river.NewWorkers()
	outbox.RegisterWorkers(workers, outbox.WorkerDeps{
		Pool:       pool,
		Dispatcher: dispatcher,
		Deliverer:  notifyConsumer,
		Log:        log,
		ExpireDue:  requests.ExpireDue,
		PollStale:  pollStale,
		Now:        time.Now,
	})
	integrity.RegisterWorkers(workers, drift, settlement, log)

	periodic := append(outbox.PeriodicJobs(), integrity.PeriodicJobs()...)

	client, err := river.NewClient(riverpgxv5.New(pool), &river.Config{
		Queues: map[string]river.QueueConfig{
			river.QueueDefault: {MaxWorkers: 4},
		},
		Workers:      workers,
		PeriodicJobs: periodic,
		Logger:       log,
		Middleware:   []rivertype.Middleware{telemetry.NewRiverMiddleware()},
	})
	if err != nil {
		log.Error("river client", "error", err)
		return 1
	}
	publisher.Bind(client)

	log.Info("worker starting")
	if err := client.Start(ctx); err != nil {
		log.Error("river start", "error", err)
		return 1
	}

	<-ctx.Done()
	log.Info("worker shutting down")
	stopCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := client.Stop(stopCtx); err != nil {
		log.Error("river stop", "error", err)
		return 1
	}
	log.Info("shutdown complete")
	return 0
}
