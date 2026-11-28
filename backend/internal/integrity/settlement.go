package integrity

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/integrity/integritydb"
)

// SettlementLine is one row from a provider daily settlement file.
type SettlementLine struct {
	ProviderRef string `json:"provider_ref"`
	Direction   string `json:"direction"` // collection | payout
	Status      string `json:"status"`
	AmountMinor int64  `json:"amount_minor"`
	Currency    string `json:"currency"`
}

// SettlementReport is the simulator (or rail) daily file for one calendar day.
type SettlementReport struct {
	Provider string           `json:"provider"`
	Date     string           `json:"date"` // YYYY-MM-DD in Africa/Addis_Ababa
	Lines    []SettlementLine `json:"lines"`
}

// ReportSource fetches a provider settlement file. Tests inject a fake.
type ReportSource interface {
	FetchDailySettlement(ctx context.Context, day time.Time) (SettlementReport, error)
}

// SettlementResult is what one settlement run produced.
type SettlementResult struct {
	ReportID   uuid.UUID
	Status     string
	Mismatches []Mismatch
}

// SettlementRunner compares a provider daily report with provider_payments.
type SettlementRunner struct {
	Pool     *pgxpool.Pool
	Source   ReportSource
	Provider string
	Log      *slog.Logger
	Now      func() time.Time
}

// Run reconciles yesterday's Addis Ababa day (or Now's day when forced in tests).
// Mismatches open a report — balances are never edited.
func (r *SettlementRunner) Run(ctx context.Context) (SettlementResult, error) {
	return r.RunForDay(ctx, time.Time{})
}

// RunForDay reconciles the Addis Ababa calendar day containing day.
// Zero day means "yesterday" in Addis so a morning job covers a closed day.
func (r *SettlementRunner) RunForDay(ctx context.Context, day time.Time) (SettlementResult, error) {
	if r == nil || r.Pool == nil {
		return SettlementResult{}, fmt.Errorf("integrity: settlement runner requires a pool")
	}
	if r.Source == nil {
		// Provider client unavailable (dev without simulator) — skip quietly.
		return SettlementResult{Status: StatusOK}, nil
	}
	log := r.Log
	if log == nil {
		log = slog.Default()
	}
	nowFn := time.Now
	if r.Now != nil {
		nowFn = r.Now
	}
	now := nowFn().UTC()
	if day.IsZero() {
		day = now.Add(-24 * time.Hour)
	}
	start, end := dayWindowAddis(day)
	providerName := r.Provider
	if providerName == "" {
		providerName = "simulator"
	}

	started := now
	file, err := r.Source.FetchDailySettlement(ctx, start)
	if err != nil {
		return r.fail(ctx, started, nowFn().UTC(), providerName, start, err)
	}
	if file.Provider == "" {
		file.Provider = providerName
	}

	q := integritydb.New(r.Pool)
	books, err := q.ListProviderPaymentsInRange(ctx, integritydb.ListProviderPaymentsInRangeParams{
		Provider: providerName,
		FromAt:   start.UTC(),
		UntilAt:  end.UTC(),
	})
	if err != nil {
		return r.fail(ctx, started, nowFn().UTC(), providerName, start, err)
	}

	byRefBooks := make(map[string]integritydb.ProviderPayment, len(books))
	for _, p := range books {
		byRefBooks[p.ProviderRef] = p
	}
	byRefRail := make(map[string]SettlementLine, len(file.Lines))
	for _, line := range file.Lines {
		byRefRail[line.ProviderRef] = line
	}

	var mismatches []Mismatch
	for ref, line := range byRefRail {
		pay, ok := byRefBooks[ref]
		if !ok {
			mismatches = append(mismatches, Mismatch{
				Type:        MismatchMissingInBooks,
				ProviderRef: ref,
				Detail:      fmt.Sprintf("rail %s %s %d %s", line.Direction, line.Status, line.AmountMinor, line.Currency),
			})
			continue
		}
		if pay.Direction != line.Direction ||
			pay.Status != line.Status ||
			pay.AmountMinor != line.AmountMinor ||
			pay.Currency != line.Currency {
			mismatches = append(mismatches, Mismatch{
				Type:        MismatchFieldDiff,
				ProviderRef: ref,
				Detail: fmt.Sprintf(
					"books=%s/%s/%d/%s rail=%s/%s/%d/%s",
					pay.Direction, pay.Status, pay.AmountMinor, pay.Currency,
					line.Direction, line.Status, line.AmountMinor, line.Currency,
				),
			})
		}
	}
	for ref, pay := range byRefBooks {
		if _, ok := byRefRail[ref]; ok {
			continue
		}
		mismatches = append(mismatches, Mismatch{
			Type:        MismatchMissingInRail,
			ProviderRef: ref,
			Detail:      fmt.Sprintf("books %s %s %d %s", pay.Direction, pay.Status, pay.AmountMinor, pay.Currency),
		})
	}

	finished := nowFn().UTC()
	status := StatusOK
	if len(mismatches) > 0 {
		status = StatusMismatch
	}
	body, err := encodeMismatches(mismatches)
	if err != nil {
		return SettlementResult{}, fmt.Errorf("integrity: encode settlement mismatches: %w", err)
	}
	reportDate := dateOnly(start.UTC())
	prov := providerName
	report, err := q.InsertIntegrityReport(ctx, integritydb.InsertIntegrityReportParams{
		ID:              uuid.Must(uuid.NewV7()),
		Kind:            KindSettlement,
		Status:          status,
		StartedAt:       started,
		FinishedAt:      finished,
		AccountsChecked: int32(len(books)),
		Mismatches:      body,
		Provider:        &prov,
		ReportDate:      &reportDate,
	})
	if err != nil {
		return SettlementResult{}, fmt.Errorf("integrity: insert settlement report: %w", err)
	}

	result := SettlementResult{
		ReportID:   report.ID,
		Status:     status,
		Mismatches: mismatches,
	}
	if status == StatusMismatch {
		log.Error("settlement mismatches",
			"report_id", report.ID,
			"provider", providerName,
			"report_date", start.Format("2006-01-02"),
			"mismatches", len(mismatches),
		)
	} else {
		log.Info("settlement check ok",
			"report_id", report.ID,
			"provider", providerName,
			"report_date", start.Format("2006-01-02"),
			"lines", len(file.Lines),
		)
	}
	return result, nil
}

func (r *SettlementRunner) fail(
	ctx context.Context,
	started, finished time.Time,
	providerName string,
	day time.Time,
	runErr error,
) (SettlementResult, error) {
	log := r.Log
	if log == nil {
		log = slog.Default()
	}
	body, _ := encodeMismatches([]Mismatch{{
		Type:   StatusError,
		Detail: runErr.Error(),
	}})
	reportDate := dateOnly(day.UTC())
	prov := providerName
	report, err := integritydb.New(r.Pool).InsertIntegrityReport(ctx, integritydb.InsertIntegrityReportParams{
		ID:              uuid.Must(uuid.NewV7()),
		Kind:            KindSettlement,
		Status:          StatusError,
		StartedAt:       started,
		FinishedAt:      finished,
		AccountsChecked: 0,
		Mismatches:      body,
		Provider:        &prov,
		ReportDate:      &reportDate,
	})
	if err != nil {
		log.Error("settlement failed and could not write report", "error", runErr, "report_error", err)
		return SettlementResult{}, fmt.Errorf("integrity: settlement: %w", runErr)
	}
	log.Error("settlement job error", "report_id", report.ID, "error", runErr)
	return SettlementResult{ReportID: report.ID, Status: StatusError}, runErr
}
