package integrity

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/integrity/integritydb"
	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
)

// DriftResult is what one drift run produced.
type DriftResult struct {
	ReportID        uuid.UUID
	Status          string
	AccountsChecked int
	DriftAccounts   int
	Mismatches      []Mismatch
}

// DriftRunner compares cached balances to posting sums and global debits to credits.
type DriftRunner struct {
	Pool *pgxpool.Pool
	Log  *slog.Logger
	Now  func() time.Time
}

// Run checks every account and writes an integrity_reports row. Never edits balances.
func (r *DriftRunner) Run(ctx context.Context) (DriftResult, error) {
	if r == nil || r.Pool == nil {
		return DriftResult{}, fmt.Errorf("integrity: drift runner requires a pool")
	}
	log := r.Log
	if log == nil {
		log = slog.Default()
	}
	now := time.Now
	if r.Now != nil {
		now = r.Now
	}
	started := now().UTC()
	q := integritydb.New(r.Pool)

	rows, err := q.ListAccountBalancesWithRecompute(ctx)
	if err != nil {
		return r.fail(ctx, q, started, now().UTC(), 0, err)
	}

	var mismatches []Mismatch
	for _, row := range rows {
		if row.CachedMinor == row.RecomputedMinor {
			continue
		}
		mismatches = append(mismatches, Mismatch{
			Type:            MismatchBalanceCache,
			AccountID:       ptrUUID(row.ID),
			Code:            row.Code,
			CachedMinor:     ptrInt64(row.CachedMinor),
			RecomputedMinor: ptrInt64(row.RecomputedMinor),
		})
	}

	totals, err := q.GlobalDebitCreditTotals(ctx)
	if err != nil {
		return r.fail(ctx, q, started, now().UTC(), len(rows), err)
	}
	if totals.DebitsMinor != totals.CreditsMinor {
		mismatches = append(mismatches, Mismatch{
			Type:         MismatchGlobalBalance,
			DebitsMinor:  ptrInt64(totals.DebitsMinor),
			CreditsMinor: ptrInt64(totals.CreditsMinor),
		})
	}

	finished := now().UTC()
	status := StatusOK
	if len(mismatches) > 0 {
		status = StatusMismatch
	}
	body, err := encodeMismatches(mismatches)
	if err != nil {
		return DriftResult{}, fmt.Errorf("integrity: encode drift mismatches: %w", err)
	}

	report, err := q.InsertIntegrityReport(ctx, integritydb.InsertIntegrityReportParams{
		ID:              uuid.Must(uuid.NewV7()),
		Kind:            KindDrift,
		Status:          status,
		StartedAt:       started,
		FinishedAt:      finished,
		AccountsChecked: int32(len(rows)),
		Mismatches:      body,
	})
	if err != nil {
		return DriftResult{}, fmt.Errorf("integrity: insert drift report: %w", err)
	}

	driftAccounts := 0
	globalImbalance := false
	for _, m := range mismatches {
		switch m.Type {
		case MismatchBalanceCache:
			driftAccounts++
		case MismatchGlobalBalance:
			globalImbalance = true
		}
	}
	// A journal that does not balance is drift even when no cache row is wrong.
	// The gauge must leave 0 so the alert fires.
	if globalImbalance {
		driftAccounts++
	}
	metrics.SetLedgerDriftAccounts(int64(driftAccounts))

	result := DriftResult{
		ReportID:        report.ID,
		Status:          status,
		AccountsChecked: len(rows),
		DriftAccounts:   driftAccounts,
		Mismatches:      mismatches,
	}
	if status == StatusMismatch {
		log.ErrorContext(ctx, "ledger drift detected",
			"report_id", report.ID,
			"accounts_checked", len(rows),
			"drift_accounts", driftAccounts,
			"mismatches", len(mismatches),
			"metric", metrics.LedgerDriftAccounts,
		)
	} else {
		log.InfoContext(ctx, "ledger drift check ok",
			"report_id", report.ID,
			"accounts_checked", len(rows),
		)
	}
	return result, nil
}

func (r *DriftRunner) fail(
	ctx context.Context,
	q *integritydb.Queries,
	started, finished time.Time,
	checked int,
	runErr error,
) (DriftResult, error) {
	log := r.Log
	if log == nil {
		log = slog.Default()
	}
	body, _ := encodeMismatches([]Mismatch{{
		Type:   StatusError,
		Detail: runErr.Error(),
	}})
	report, err := q.InsertIntegrityReport(ctx, integritydb.InsertIntegrityReportParams{
		ID:              uuid.Must(uuid.NewV7()),
		Kind:            KindDrift,
		Status:          StatusError,
		StartedAt:       started,
		FinishedAt:      finished,
		AccountsChecked: int32(checked),
		Mismatches:      body,
	})
	if err != nil {
		log.Error("ledger drift failed and could not write report", "error", runErr, "report_error", err)
		return DriftResult{}, fmt.Errorf("integrity: drift: %w", runErr)
	}
	log.Error("ledger drift job error", "report_id", report.ID, "error", runErr)
	return DriftResult{
		ReportID:        report.ID,
		Status:          StatusError,
		AccountsChecked: checked,
	}, runErr
}
