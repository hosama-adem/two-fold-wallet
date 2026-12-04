package admin_test

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/hosama-adem/twofold/backend/internal/admin"
)

// TestCreatorCannotApproveOwnAdjustment is the Day 42 done-when.
// The maker's approve and reject are refused, the row stays pending, and no
// journal exists. A second finance officer approves it, and that approval is
// a balanced adjustment journal.
func TestCreatorCannotApproveOwnAdjustment(t *testing.T) {
	h := newHarness(t)
	maker := h.signIn(uniqueStaff(h, admin.RoleFinance))
	checker := h.signIn(uniqueStaff(h, admin.RoleFinance))
	support := h.signIn(uniqueStaff(h, admin.RoleSupport))

	suspense := h.accountID("suspense")
	revenue := h.accountID("fee_revenue")
	body := map[string]any{
		"reason":       "Move 250.00 ETB from suspense into fee revenue",
		"evidence_url": "https://files.example/settlement-2026-12-03.pdf",
		"currency":     "ETB",
		"lines": []map[string]any{
			{"account_id": suspense, "direction": "debit", "amount_minor": 25_000},
			{"account_id": revenue, "direction": "credit", "amount_minor": 25_000},
		},
	}

	rec := h.do(http.MethodPost, "/admin/v1/adjustments", support.AccessToken, body)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)

	rec = h.do(http.MethodPost, "/admin/v1/adjustments", maker.AccessToken, body)
	h.check(http.MethodPost, "/admin/v1/adjustments", rec)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status=%d body=%s", rec.Code, rec.Body.String())
	}
	var created admin.AdjustmentResult
	mustJSON(t, rec, &created)
	if created.Adjustment.Status != "pending" || created.Adjustment.JournalID != nil || created.Adjustment.TransactionID != nil {
		t.Fatalf("draft posted early: %+v", created.Adjustment)
	}
	if created.Adjustment.CreatedBy.ID != maker.Staff.ID {
		t.Fatalf("creator=%s maker=%s", created.Adjustment.CreatedBy.ID, maker.Staff.ID)
	}
	id := created.Adjustment.ID.String()
	path := "/admin/v1/adjustments/" + id

	rec = h.do(http.MethodPost, path+"/approve", maker.AccessToken, map[string]string{"reason": "I wrote this, so I cannot post it"})
	h.check(http.MethodPost, path+"/approve", rec)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeSelfApproval)
	h.assertNoJournal(created.Adjustment.ID)

	rec = h.do(http.MethodPost, path+"/reject", maker.AccessToken, map[string]string{"reason": "I wrote this, so I cannot reject it"})
	h.check(http.MethodPost, path+"/reject", rec)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeSelfApproval)
	h.assertNoJournal(created.Adjustment.ID)

	// The database refuses the same decision even if the service is skipped.
	ctx := context.Background()
	_, err := h.pool.Exec(ctx, `
		UPDATE adjustments
		SET status = 'rejected',
		    decided_by = created_by,
		    decision_reason = 'skipping the service',
		    decided_at = now()
		WHERE id = $1
	`, created.Adjustment.ID)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" || pgErr.ConstraintName != "adjustments_decider_not_creator" {
		t.Fatalf("self-decision constraint: %v", err)
	}

	rec = h.do(http.MethodPost, path+"/approve", checker.AccessToken, map[string]string{"reason": "Settlement file matches the suspense balance"})
	h.check(http.MethodPost, path+"/approve", rec)
	if rec.Code != http.StatusOK {
		t.Fatalf("approve status=%d body=%s", rec.Code, rec.Body.String())
	}
	var approved admin.AdjustmentResult
	mustJSON(t, rec, &approved)
	if approved.Adjustment.Status != "approved" || approved.Adjustment.JournalID == nil || approved.Adjustment.TransactionID == nil {
		t.Fatalf("approval did not post: %+v", approved.Adjustment)
	}
	if approved.Adjustment.DecidedBy == nil || approved.Adjustment.DecidedBy.ID != checker.Staff.ID {
		t.Fatalf("decider=%v", approved.Adjustment.DecidedBy)
	}
	h.assertBalancedJournal(*approved.Adjustment.JournalID, 25_000)

	rec = h.do(http.MethodPost, path+"/approve", checker.AccessToken, map[string]string{"reason": "Posting it a second time"})
	h.check(http.MethodPost, path+"/approve", rec)
	assertProblem(t, rec, http.StatusConflict, admin.CodeAdjustmentDecided)

	var audits int
	if err := h.pool.QueryRow(ctx, `
		SELECT count(*) FROM audit_logs
		WHERE target_id = $1 AND action IN ('adjustment.created', 'adjustment.approved')
	`, created.Adjustment.ID).Scan(&audits); err != nil {
		t.Fatal(err)
	}
	if audits != 2 {
		t.Fatalf("audit rows=%d", audits)
	}

	rec = h.do(http.MethodGet, "/admin/v1/audit-logs?action=adjustment.approved&actor_kind=staff", checker.AccessToken, nil)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)

	compliance := h.signIn(uniqueStaff(h, admin.RoleCompliance))
	auditPath := "/admin/v1/audit-logs?action=adjustment.approved&q=" + url.QueryEscape(approved.Adjustment.DecidedBy.DisplayName)
	rec = h.do(http.MethodGet, auditPath, compliance.AccessToken, nil)
	h.check(http.MethodGet, auditPath, rec)
	if rec.Code != http.StatusOK {
		t.Fatalf("audit status=%d body=%s", rec.Code, rec.Body.String())
	}
	var page admin.AuditPage
	mustJSON(t, rec, &page)
	found := false
	for _, item := range page.Items {
		if item.TargetID != nil && *item.TargetID == created.Adjustment.ID && item.Action == admin.ActionAdjustmentApproved {
			found = true
		}
	}
	if !found {
		t.Fatalf("approved adjustment missing from filtered audit page: %+v", page.Items)
	}
}

func TestUnbalancedAdjustmentIsNotStored(t *testing.T) {
	h := newHarness(t)
	maker := h.signIn(uniqueStaff(h, admin.RoleFinance))
	suspense := h.accountID("suspense")
	revenue := h.accountID("fee_revenue")

	rec := h.do(http.MethodPost, "/admin/v1/adjustments", maker.AccessToken, map[string]any{
		"reason":   "This draft does not balance",
		"currency": "ETB",
		"lines": []map[string]any{
			{"account_id": suspense, "direction": "debit", "amount_minor": 10_000},
			{"account_id": revenue, "direction": "credit", "amount_minor": 9_000},
		},
	})
	h.check(http.MethodPost, "/admin/v1/adjustments", rec)
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")

	ctx := context.Background()
	_, err := h.pool.Exec(ctx, `
		INSERT INTO adjustments (
			id, status, reason, currency, amount_minor, lines, created_by, created_at
		) VALUES (
			$1, 'pending', 'raw unbalanced insert', 'ETB', 100,
			$2::jsonb, $3, now()
		)
	`, uuid.New(), `[
		{"account_id":"`+suspense+`","direction":"debit","amount_minor":100},
		{"account_id":"`+revenue+`","direction":"credit","amount_minor":90}
	]`, maker.Staff.ID)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" || pgErr.ConstraintName != "adjustments_lines_balanced" {
		t.Fatalf("balance constraint: %v", err)
	}
}

func (h *harness) accountID(code string) string {
	h.t.Helper()
	var id uuid.UUID
	if err := h.pool.QueryRow(context.Background(), `SELECT id FROM accounts WHERE code = $1`, code).Scan(&id); err != nil {
		h.t.Fatalf("account %s: %v", code, err)
	}
	return id.String()
}

func (h *harness) assertNoJournal(id uuid.UUID) {
	h.t.Helper()
	var journalID *uuid.UUID
	var status string
	if err := h.pool.QueryRow(context.Background(), `
		SELECT status, journal_id FROM adjustments WHERE id = $1
	`, id).Scan(&status, &journalID); err != nil {
		h.t.Fatal(err)
	}
	if status != "pending" || journalID != nil {
		h.t.Fatalf("status=%s journal=%v", status, journalID)
	}
}

func (h *harness) assertBalancedJournal(journalID uuid.UUID, amount int64) {
	h.t.Helper()
	var kind string
	var debits, credits int64
	if err := h.pool.QueryRow(context.Background(), `
		SELECT j.kind,
		       coalesce(sum(p.amount_minor) FILTER (WHERE p.direction = 'debit'), 0),
		       coalesce(sum(p.amount_minor) FILTER (WHERE p.direction = 'credit'), 0)
		FROM journal_entries j
		JOIN postings p ON p.journal_id = j.id
		WHERE j.id = $1
		GROUP BY j.kind
	`, journalID).Scan(&kind, &debits, &credits); err != nil {
		h.t.Fatal(err)
	}
	if kind != "adjustment" || debits != amount || credits != amount {
		h.t.Fatalf("kind=%s debits=%d credits=%d", kind, debits, credits)
	}
}
