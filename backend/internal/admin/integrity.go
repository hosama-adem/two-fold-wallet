package admin

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// ActionIntegrityCheckRun records a staff member running a check by hand.
const ActionIntegrityCheckRun = "integrity.check.run"

const (
	recentReports = 20
	// checkTimeout bounds a run started from the console. The run is detached
	// from the request, so closing the tab does not lose the report.
	checkTimeout = 2 * time.Minute
)

// Check runs one integrity job now and returns the id of the report it wrote.
// A Check that fails after writing its error report returns both.
type Check func(ctx context.Context) (uuid.UUID, error)

// CheckInput names the check to run: drift or settlement.
type CheckInput struct {
	Kind string `json:"kind"`
}

// IntegrityReportSummary is one report without its mismatch lines.
type IntegrityReportSummary struct {
	ID              uuid.UUID `json:"id"`
	Kind            string    `json:"kind"`
	Status          string    `json:"status"`
	StartedAt       time.Time `json:"started_at"`
	FinishedAt      time.Time `json:"finished_at"`
	AccountsChecked int32     `json:"accounts_checked"`
	Provider        *string   `json:"provider"`
	ReportDate      *string   `json:"report_date"`
	MismatchCount   int       `json:"mismatch_count"`
	CreatedAt       time.Time `json:"created_at"`
}

// IntegrityReport is a report with every mismatch it found.
type IntegrityReport struct {
	IntegrityReportSummary
	Mismatches []integrity.Mismatch `json:"mismatches"`
}

// IntegrityOverview is the integrity page: the latest of each check, the
// recent history, and which checks can be run from here.
type IntegrityOverview struct {
	Drift      *IntegrityReport         `json:"drift"`
	Settlement *IntegrityReport         `json:"settlement"`
	Recent     []IntegrityReportSummary `json:"recent"`
	Runnable   []string                 `json:"runnable"`
}

// CheckRun is the report a console run wrote, and the audit row for the run.
type CheckRun struct {
	Report  IntegrityReport `json:"report"`
	AuditID uuid.UUID       `json:"audit_id"`
}

// IntegrityOverview loads the integrity page.
func (s *Service) IntegrityOverview(ctx context.Context) (IntegrityOverview, error) {
	out := IntegrityOverview{Runnable: s.runnable()}
	var err error
	if out.Drift, err = s.latestReport(ctx, integrity.KindDrift); err != nil {
		return IntegrityOverview{}, err
	}
	if out.Settlement, err = s.latestReport(ctx, integrity.KindSettlement); err != nil {
		return IntegrityOverview{}, err
	}
	rows, err := s.q.ListIntegrityReports(ctx, recentReports)
	if err != nil {
		return IntegrityOverview{}, err
	}
	out.Recent = make([]IntegrityReportSummary, 0, len(rows))
	for _, r := range rows {
		report, err := integrityReport(r)
		if err != nil {
			return IntegrityOverview{}, err
		}
		out.Recent = append(out.Recent, report.IntegrityReportSummary)
	}
	return out, nil
}

// RunCheck runs a check now, on behalf of a staff member. The check only
// reads the books and writes a report; it never changes a balance.
func (s *Service) RunCheck(ctx context.Context, p Principal, in CheckInput, meta Meta) (CheckRun, error) {
	if in.Kind != integrity.KindDrift && in.Kind != integrity.KindSettlement {
		return CheckRun{}, httpx.ValidationFailed(`kind must be "drift" or "settlement".`)
	}
	check, ok := s.checks[in.Kind]
	if !ok || check == nil {
		return CheckRun{}, checkUnavailable(in.Kind)
	}

	runCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), checkTimeout)
	defer cancel()
	reportID, runErr := check(runCtx)
	if runErr != nil {
		s.log.Error("integrity check from console failed", "kind", in.Kind, "report_id", reportID, "error", runErr)
	}
	if reportID == uuid.Nil {
		return CheckRun{}, checkFailed()
	}
	row, err := s.q.GetIntegrityReport(runCtx, reportID)
	if err != nil {
		return CheckRun{}, err
	}
	report, err := integrityReport(row)
	if err != nil {
		return CheckRun{}, err
	}

	auditID := uuid.Must(uuid.NewV7())
	if err := s.audit.Record(runCtx, s.staffEntry(p, meta, audit.Entry{
		ID:         auditID,
		Action:     ActionIntegrityCheckRun,
		TargetType: "integrity_report",
		TargetID:   &reportID,
		Summary: map[string]any{
			"kind":       report.Kind,
			"status":     report.Status,
			"mismatches": report.MismatchCount,
		},
	})); err != nil {
		return CheckRun{}, err
	}
	return CheckRun{Report: report, AuditID: auditID}, nil
}

func (s *Service) runnable() []string {
	out := []string{}
	for _, kind := range []string{integrity.KindDrift, integrity.KindSettlement} {
		if s.checks[kind] != nil {
			out = append(out, kind)
		}
	}
	return out
}

func (s *Service) latestReport(ctx context.Context, kind string) (*IntegrityReport, error) {
	row, err := s.q.LatestIntegrityReport(ctx, kind)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	report, err := integrityReport(row)
	if err != nil {
		return nil, err
	}
	return &report, nil
}

func integrityReport(r admindb.IntegrityReport) (IntegrityReport, error) {
	mismatches := []integrity.Mismatch{}
	if len(r.Mismatches) > 0 {
		if err := json.Unmarshal(r.Mismatches, &mismatches); err != nil {
			return IntegrityReport{}, err
		}
	}
	var day *string
	if r.ReportDate != nil {
		d := r.ReportDate.Format(time.DateOnly)
		day = &d
	}
	return IntegrityReport{
		IntegrityReportSummary: IntegrityReportSummary{
			ID: r.ID, Kind: r.Kind, Status: r.Status, StartedAt: r.StartedAt, FinishedAt: r.FinishedAt,
			AccountsChecked: r.AccountsChecked, Provider: r.Provider, ReportDate: day,
			MismatchCount: len(mismatches), CreatedAt: r.CreatedAt,
		},
		Mismatches: mismatches,
	}, nil
}