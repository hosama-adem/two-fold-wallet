package admin_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/admin"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/risk"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
)

// TestReleaseHeldTransferCompletesOnce is the Day 44 done-when: releasing a
// held transfer posts one journal, and releasing it again posts nothing.
func TestReleaseHeldTransferCompletesOnce(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	sender := h.newCustomer("Hana Held")
	recipient := h.newCustomer("Yonas Held")
	h.topUp(sender, 400_000)
	if _, err := h.pool.Exec(ctx, `UPDATE users SET kyc_tier = 1 WHERE id IN ($1, $2)`, sender.userID, recipient.userID); err != nil {
		t.Fatal(err)
	}

	engine := risk.NewService(h.pool, risk.DefaultConfig()).WithLog(slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc := transfer.NewService(h.pool).WithRisk(engine)
	const amount = int64(100_000)
	quote, err := svc.Preview(ctx, transfer.PreviewRequest{
		SenderUserID: sender.userID, RecipientQuery: recipient.phone,
		AmountMinor: amount, Currency: ledger.CurrencyETB,
	})
	if err != nil {
		t.Fatal(err)
	}
	out, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID: sender.userID, RecipientUserID: recipient.userID,
		AmountMinor: amount, Currency: ledger.CurrencyETB,
		ExpectedFeeMinor: quote.FeeMinor, DeviceFingerprint: "brand-new-phone",
	})
	if err != nil {
		t.Fatalf("transfer: %v", err)
	}
	if out.Transaction.Status != "needs_review" {
		t.Fatalf("status=%s want needs_review", out.Transaction.Status)
	}

	var flagID uuid.UUID
	if err := h.pool.QueryRow(ctx, `
		SELECT f.id FROM risk_flags f
		JOIN risk_decisions d ON d.id = f.decision_id
		WHERE d.transaction_id = $1 AND f.status = 'open'
	`, out.Transaction.ID).Scan(&flagID); err != nil {
		t.Fatal(err)
	}

	compliance := h.signIn(uniqueStaff(h, admin.RoleCompliance))
	finance := h.signIn(uniqueStaff(h, admin.RoleFinance))
	release := "/admin/v1/risk/flags/" + flagID.String() + "/release"
	body := map[string]string{"reason": "Amount matches her usual shop payment."}

	rec := h.do(http.MethodPost, release, finance.AccessToken, body)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)

	rec = h.do(http.MethodPost, release, compliance.AccessToken, map[string]string{"reason": "no"})
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")

	list := "/admin/v1/risk/flags?status=open&outcome=hold&q=Hana"
	rec = h.do(http.MethodGet, list, compliance.AccessToken, nil)
	h.check(http.MethodGet, "/admin/v1/risk/flags", rec)
	var queue struct {
		Items []admin.RiskFlag `json:"items"`
	}
	mustJSON(t, rec, &queue)
	if len(queue.Items) != 1 || !queue.Items[0].Held || queue.Items[0].ID != flagID {
		t.Fatalf("queue=%+v", queue.Items)
	}
	if len(queue.Items[0].Rules) == 0 {
		t.Fatal("queue row has no fired rules")
	}

	detailPath := "/admin/v1/risk/flags/" + flagID.String()
	rec = h.do(http.MethodGet, detailPath, compliance.AccessToken, nil)
	h.check(http.MethodGet, detailPath, rec)
	var detail admin.RiskFlagDetail
	mustJSON(t, rec, &detail)
	if detail.Customer.DisplayName != "Hana Held" || len(detail.History) == 0 {
		t.Fatalf("detail=%+v history=%d", detail.Customer, len(detail.History))
	}

	var beforeLedger int64
	if err := h.pool.QueryRow(ctx, `
		SELECT ledger_balance_minor FROM wallet_balances WHERE wallet_id = $1
	`, sender.walletID).Scan(&beforeLedger); err != nil {
		t.Fatal(err)
	}

	rec = h.do(http.MethodPost, release, compliance.AccessToken, body)
	h.check(http.MethodPost, release, rec)
	var decided admin.RiskResult
	mustJSON(t, rec, &decided)
	if decided.Effect != "completed" || decided.Flag.Status != "cleared" || decided.Flag.Held {
		t.Fatalf("release=%+v", decided)
	}

	rec = h.do(http.MethodPost, release, compliance.AccessToken, body)
	h.check(http.MethodPost, release, rec)
	assertProblem(t, rec, http.StatusConflict, admin.CodeRiskDecided)

	var journals int
	var status, hold, reason string
	var ledgerBal, held int64
	if err := h.pool.QueryRow(ctx, `
		SELECT
			(SELECT COUNT(*) FROM journal_entries WHERE transaction_id = $1),
			(SELECT status FROM transactions WHERE id = $1),
			(SELECT status FROM wallet_holds WHERE transaction_id = $1 AND kind = 'risk'),
			(SELECT reason FROM transaction_events WHERE transaction_id = $1 AND to_status = 'completed'),
			(SELECT ledger_balance_minor FROM wallet_balances WHERE wallet_id = $2),
			(SELECT held_minor FROM wallet_balances WHERE wallet_id = $2)
	`, out.Transaction.ID, sender.walletID).Scan(&journals, &status, &hold, &reason, &ledgerBal, &held); err != nil {
		t.Fatal(err)
	}
	if journals != 1 || status != "completed" || hold != "posted" || held != 0 {
		t.Fatalf("journals=%d status=%s hold=%s held=%d", journals, status, hold, held)
	}
	if ledgerBal != beforeLedger-(amount+quote.FeeMinor) {
		t.Fatalf("ledger=%d want %d", ledgerBal, beforeLedger-(amount+quote.FeeMinor))
	}
	if strings.Contains(strings.ToLower(reason), "fraud") {
		t.Fatalf("reason says fraud: %q", reason)
	}

	var action string
	if err := h.pool.QueryRow(ctx, `SELECT action FROM audit_logs WHERE id = $1`, decided.AuditID).Scan(&action); err != nil {
		t.Fatal(err)
	}
	if action != admin.ActionRiskReleased {
		t.Fatalf("audit action=%s", action)
	}
}

// TestRejectHeldTransferRefunds returns the reservation and posts no journal.
func TestRejectHeldTransferRefunds(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	sender := h.newCustomer("Sara Review")
	recipient := h.newCustomer("Kebede Review")
	h.topUp(sender, 400_000)
	if _, err := h.pool.Exec(ctx, `UPDATE users SET kyc_tier = 1 WHERE id IN ($1, $2)`, sender.userID, recipient.userID); err != nil {
		t.Fatal(err)
	}

	engine := risk.NewService(h.pool, risk.DefaultConfig())
	svc := transfer.NewService(h.pool).WithRisk(engine)
	const amount = int64(100_000)
	quote, err := svc.Preview(ctx, transfer.PreviewRequest{
		SenderUserID: sender.userID, RecipientQuery: recipient.phone,
		AmountMinor: amount, Currency: ledger.CurrencyETB,
	})
	if err != nil {
		t.Fatal(err)
	}
	out, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID: sender.userID, RecipientUserID: recipient.userID,
		AmountMinor: amount, Currency: ledger.CurrencyETB,
		ExpectedFeeMinor: quote.FeeMinor, DeviceFingerprint: "brand-new-phone",
	})
	if err != nil {
		t.Fatal(err)
	}

	var flagID uuid.UUID
	var ledgerBefore, heldBefore int64
	if err := h.pool.QueryRow(ctx, `
		SELECT f.id,
			(SELECT ledger_balance_minor FROM wallet_balances WHERE wallet_id = $2),
			(SELECT held_minor FROM wallet_balances WHERE wallet_id = $2)
		FROM risk_flags f
		JOIN risk_decisions d ON d.id = f.decision_id
		WHERE d.transaction_id = $1
	`, out.Transaction.ID, sender.walletID).Scan(&flagID, &ledgerBefore, &heldBefore); err != nil {
		t.Fatal(err)
	}
	if heldBefore != amount+quote.FeeMinor {
		t.Fatalf("held=%d want %d", heldBefore, amount+quote.FeeMinor)
	}

	compliance := h.signIn(uniqueStaff(h, admin.RoleCompliance))
	reject := "/admin/v1/risk/flags/" + flagID.String() + "/reject"
	rec := h.do(http.MethodPost, reject, compliance.AccessToken, map[string]string{
		"reason": "She says she did not mean to send this.",
	})
	h.check(http.MethodPost, reject, rec)
	var decided admin.RiskResult
	mustJSON(t, rec, &decided)
	if decided.Effect != "refunded" || decided.Flag.Status != "confirmed" {
		t.Fatalf("reject=%+v", decided)
	}

	rec = h.do(http.MethodPost, reject, compliance.AccessToken, map[string]string{
		"reason": "Trying the same return again.",
	})
	assertProblem(t, rec, http.StatusConflict, admin.CodeRiskDecided)

	var journals int
	var status, hold string
	var ledgerAfter, heldAfter int64
	if err := h.pool.QueryRow(ctx, `
		SELECT
			(SELECT COUNT(*) FROM journal_entries WHERE transaction_id = $1),
			(SELECT status FROM transactions WHERE id = $1),
			(SELECT status FROM wallet_holds WHERE transaction_id = $1 AND kind = 'risk'),
			(SELECT ledger_balance_minor FROM wallet_balances WHERE wallet_id = $2),
			(SELECT held_minor FROM wallet_balances WHERE wallet_id = $2)
	`, out.Transaction.ID, sender.walletID).Scan(&journals, &status, &hold, &ledgerAfter, &heldAfter); err != nil {
		t.Fatal(err)
	}
	if journals != 0 || status != "failed" || hold != "released" || heldAfter != 0 || ledgerAfter != ledgerBefore {
		t.Fatalf("journals=%d status=%s hold=%s held=%d ledger=%d/%d", journals, status, hold, heldAfter, ledgerAfter, ledgerBefore)
	}
}
