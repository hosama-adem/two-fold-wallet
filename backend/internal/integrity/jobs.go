package integrity

import (
	"context"
	"log/slog"
	"time"

	"github.com/riverqueue/river"
)

// DriftArgs triggers one ledger drift check.
type DriftArgs struct{}

func (DriftArgs) Kind() string { return "integrity.drift" }

// SettlementArgs triggers one provider settlement reconciliation.
type SettlementArgs struct{}

func (SettlementArgs) Kind() string { return "integrity.settlement" }

// DriftWorker runs the nightly (and on-demand) drift monitor.
type DriftWorker struct {
	river.WorkerDefaults[DriftArgs]
	Runner *DriftRunner
}

func (w *DriftWorker) Work(ctx context.Context, _ *river.Job[DriftArgs]) error {
	if w.Runner == nil {
		return nil
	}
	_, err := w.Runner.Run(ctx)
	return err
}

// SettlementWorker runs daily settlement reconciliation.
type SettlementWorker struct {
	river.WorkerDefaults[SettlementArgs]
	Runner *SettlementRunner
}

func (w *SettlementWorker) Work(ctx context.Context, _ *river.Job[SettlementArgs]) error {
	if w.Runner == nil {
		return nil
	}
	_, err := w.Runner.Run(ctx)
	return err
}

// RegisterWorkers adds integrity River workers.
func RegisterWorkers(workers *river.Workers, drift *DriftRunner, settlement *SettlementRunner, log *slog.Logger) {
	_ = log
	river.AddWorker(workers, &DriftWorker{Runner: drift})
	river.AddWorker(workers, &SettlementWorker{Runner: settlement})
}

// PeriodicJobs returns nightly drift and daily settlement schedules (PRD §11.5).
func PeriodicJobs() []*river.PeriodicJob {
	return []*river.PeriodicJob{
		river.NewPeriodicJob(
			river.PeriodicInterval(24*time.Hour),
			func() (river.JobArgs, *river.InsertOpts) { return DriftArgs{}, nil },
			&river.PeriodicJobOpts{RunOnStart: true},
		),
		river.NewPeriodicJob(
			river.PeriodicInterval(24*time.Hour),
			func() (river.JobArgs, *river.InsertOpts) { return SettlementArgs{}, nil },
			&river.PeriodicJobOpts{RunOnStart: true},
		),
	}
}
