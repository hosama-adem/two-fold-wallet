package admin_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/admin"
)

// TestDecisionsLandInAuditLogs is the Day 40 "done when": a freeze, an
// approval, and a rejection each show up in audit_logs, signed by the staff
// member, with the reason and the state before and after.
func TestDecisionsLandInAuditLogs(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	c := h.newCustomer("Almaz Review")
	compliance := h.signIn(uniqueStaff(h, admin.RoleCompliance))
	me := h.me(compliance.AccessToken)

	// Approve: tier 0 -> 1.
	first := h.submitKYC(c.userID, 1)
	approve := "/admin/v1/kyc/submissions/" + first.String() + "/approve"
	rec := h.do(http.MethodPost, approve, compliance.AccessToken, map[string]string{"reason": "  "})
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")

	rec = h.do(http.MethodPost, approve, compliance.AccessToken, map[string]string{"reason": "ID matches the registry."})
	h.check(http.MethodPost, approve, rec)
	var approved admin.KYCDecision
	mustJSON(t, rec, &approved)
	if approved.Status != "approved" || approved.TierBefore != 0 || approved.TierAfter != 1 {
		t.Fatalf("approve=%+v", approved)
	}
	if got := h.tier(c.userID); got != 1 {
		t.Fatalf("tier after approval=%d want 1", got)
	}

	rec = h.do(http.MethodPost, approve, compliance.AccessToken, map[string]string{"reason": "Approving twice."})
	h.check(http.MethodPost, approve, rec)
	assertProblem(t, rec, http.StatusConflict, admin.CodeKYCDecided)

	// Reject: the tier does not move.
	second := h.submitKYC(c.userID, 2)
	reject := "/admin/v1/kyc/submissions/" + second.String() + "/reject"
	rec = h.do(http.MethodPost, reject, compliance.AccessToken, map[string]string{"reason": "Trade licence has expired."})
	h.check(http.MethodPost, reject, rec)
	var rejected admin.KYCDecision
	mustJSON(t, rec, &rejected)
	if rejected.Status != "rejected" || rejected.TierBefore != 1 || rejected.TierAfter != 1 {
		t.Fatalf("reject=%+v", rejected)
	}
	if got := h.tier(c.userID); got != 1 {
		t.Fatalf("tier after rejection=%d want 1", got)
	}

	// Freeze send-only, switch to full, then unfreeze.
	freeze := "/admin/v1/wallets/" + c.walletID.String() + "/freeze"
	unfreeze := "/admin/v1/wallets/" + c.walletID.String() + "/unfreeze"
	rec = h.do(http.MethodPost, unfreeze, compliance.AccessToken, map[string]string{"reason": "Nothing to undo."})
	assertProblem(t, rec, http.StatusConflict, admin.CodeWalletNotFrozen)
	rec = h.do(http.MethodPost, freeze, compliance.AccessToken, map[string]string{"mode": "partial", "reason": "Bad mode."})
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")

	rec = h.do(http.MethodPost, freeze, compliance.AccessToken, map[string]string{"mode": "debit", "reason": "Fraud report, case 4411."})
	h.check(http.MethodPost, freeze, rec)
	var frozen admin.WalletFreeze
	mustJSON(t, rec, &frozen)
	if frozen.Status != "frozen" || frozen.FreezeMode != "debit" || frozen.FrozenReason == nil {
		t.Fatalf("freeze=%+v", frozen)
	}
	rec = h.do(http.MethodPost, freeze, compliance.AccessToken, map[string]string{"mode": "debit", "reason": "Again."})
	assertProblem(t, rec, http.StatusConflict, admin.CodeWalletFrozen)
	rec = h.do(http.MethodPost, freeze, compliance.AccessToken, map[string]string{"mode": "full", "reason": "Funds traced to the fraud."})
	h.check(http.MethodPost, freeze, rec)
	var full admin.WalletFreeze
	mustJSON(t, rec, &full)

	rec = h.do(http.MethodPost, unfreeze, compliance.AccessToken, map[string]string{"reason": "Case 4411 closed."})
	h.check(http.MethodPost, unfreeze, rec)
	var thawed admin.WalletFreeze
	mustJSON(t, rec, &thawed)
	if thawed.Status != "active" || thawed.FreezeMode != "none" || thawed.FrozenReason != nil {
		t.Fatalf("unfreeze=%+v", thawed)
	}

	// Each decision is one audit row, under the id the response returned.
	for _, want := range []struct {
		id     uuid.UUID
		action string
		before map[string]any
		after  map[string]any
		reason string
	}{
		{approved.AuditID, admin.ActionKYCApproved, map[string]any{"status": "submitted", "kyc_tier": 0.0}, map[string]any{"status": "approved", "kyc_tier": 1.0}, "ID matches the registry."},
		{rejected.AuditID, admin.ActionKYCRejected, map[string]any{"status": "submitted", "kyc_tier": 1.0}, map[string]any{"status": "rejected", "kyc_tier": 1.0}, "Trade licence has expired."},
		{frozen.AuditID, admin.ActionWalletFrozen, map[string]any{"status": "active", "freeze_mode": "none", "frozen_reason": nil}, map[string]any{"status": "frozen", "freeze_mode": "debit", "frozen_reason": "Fraud report, case 4411."}, "Fraud report, case 4411."},
		{full.AuditID, admin.ActionWalletFrozen, map[string]any{"status": "frozen", "freeze_mode": "debit", "frozen_reason": "Fraud report, case 4411."}, map[string]any{"status": "frozen", "freeze_mode": "full", "frozen_reason": "Funds traced to the fraud."}, "Funds traced to the fraud."},
		{thawed.AuditID, admin.ActionWalletUnfrozen, map[string]any{"status": "frozen", "freeze_mode": "full", "frozen_reason": "Funds traced to the fraud."}, map[string]any{"status": "active", "freeze_mode": "none", "frozen_reason": nil}, "Case 4411 closed."},
	} {
		var (
			action, kind string
			staffID      *uuid.UUID
			userID       *uuid.UUID
			raw          []byte
		)
		if err := h.pool.QueryRow(ctx, `
			SELECT action, actor_kind, actor_staff_id, actor_user_id, summary
			FROM audit_logs WHERE id = $1
		`, want.id).Scan(&action, &kind, &staffID, &userID, &raw); err != nil {
			t.Fatalf("%s: audit row %s: %v", want.action, want.id, err)
		}
		if action != want.action || kind != "staff" || staffID == nil || *staffID != me.ID || userID != nil {
			t.Fatalf("%s: action=%s kind=%s staff=%v user=%v", want.action, action, kind, staffID, userID)
		}
		var summary map[string]any
		if err := json.Unmarshal(raw, &summary); err != nil {
			t.Fatal(err)
		}
		if summary["reason"] != want.reason || summary["user_id"] != c.userID.String() || summary["staff_role"] != "compliance" {
			t.Fatalf("%s summary=%v", want.action, summary)
		}
		assertSubset(t, want.action+" before", summary["before"], want.before)
		assertSubset(t, want.action+" after", summary["after"], want.after)
	}

	// The customer page's history shows the same five decisions, named.
	path := "/admin/v1/users/" + c.userID.String() + "/staff-actions"
	rec = h.do(http.MethodGet, path, compliance.AccessToken, nil)
	h.check(http.MethodGet, path, rec)
	var history struct {
		Items []admin.StaffAction `json:"items"`
	}
	mustJSON(t, rec, &history)
	if len(history.Items) != 5 {
		t.Fatalf("staff actions=%d want 5: %s", len(history.Items), rec.Body.String())
	}
	if a := history.Items[0]; a.Action != admin.ActionWalletUnfrozen || a.Actor == nil || a.Actor.ID != me.ID {
		t.Fatalf("newest staff action=%+v", a)
	}
}

func TestSupportFindsCustomersButCannotChangeThem(t *testing.T) {
	h := newHarness(t)
	c := h.newCustomer("Tsehay " + strings.ToUpper(uuid.NewString()[:6]))
	sub := h.submitKYC(c.userID, 1)
	support := h.signIn(uniqueStaff(h, admin.RoleSupport)).AccessToken

	// By part of the name, by local-format phone, by the last digits, by id.
	local := "0" + strings.TrimPrefix(c.phone, "+251")
	for _, q := range []string{c.name[len("Tsehay "):], local[:7], c.phone[len(c.phone)-6:], c.userID.String()} {
		path := "/admin/v1/users?q=" + urlQuery(q)
		rec := h.do(http.MethodGet, path, support, nil)
		h.check(http.MethodGet, "/admin/v1/users", rec)
		var list struct {
			Items []admin.CustomerSummary `json:"items"`
		}
		mustJSON(t, rec, &list)
		if !containsCustomer(list.Items, c.userID) {
			t.Errorf("search %q did not find the customer: %s", q, rec.Body.String())
		}
	}
	rec := h.do(http.MethodGet, "/admin/v1/users?q=x", support, nil)
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")

	path := "/admin/v1/users/" + c.userID.String()
	rec = h.do(http.MethodGet, path, support, nil)
	h.check(http.MethodGet, path, rec)
	var detail admin.CustomerDetail
	mustJSON(t, rec, &detail)
	if detail.Customer.Phone != c.phone || len(detail.Wallets) != 1 || detail.Wallets[0].ID != c.walletID {
		t.Fatalf("detail=%+v", detail)
	}
	if len(detail.KYC) != 1 || detail.KYC[0].Status != "submitted" {
		t.Fatalf("detail kyc=%+v", detail.KYC)
	}
	if strings.Contains(rec.Body.String(), "national_id") {
		t.Fatal("support's customer page carries KYC identity data")
	}

	for _, missing := range []string{"/admin/v1/users/" + uuid.NewString(), "/admin/v1/users/not-a-uuid"} {
		rec := h.do(http.MethodGet, missing, support, nil)
		assertProblem(t, rec, http.StatusNotFound, "not_found")
	}

	// Looking is all support may do.
	for _, r := range []struct{ method, path string }{
		{http.MethodGet, "/admin/v1/kyc/submissions"},
		{http.MethodPost, "/admin/v1/kyc/submissions/" + sub.String() + "/approve"},
		{http.MethodPost, "/admin/v1/kyc/submissions/" + sub.String() + "/reject"},
		{http.MethodPost, "/admin/v1/wallets/" + c.walletID.String() + "/freeze"},
		{http.MethodPost, "/admin/v1/wallets/" + c.walletID.String() + "/unfreeze"},
		{http.MethodGet, "/admin/v1/users/" + c.userID.String() + "/staff-actions"},
	} {
		rec := h.do(r.method, r.path, support, map[string]string{"reason": "Trying my luck.", "mode": "full"})
		assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)
	}
	if got := h.tier(c.userID); got != 0 {
		t.Fatalf("tier moved to %d", got)
	}

	// Finance reads the books, not people.
	finance := h.signIn(uniqueStaff(h, admin.RoleFinance)).AccessToken
	rec = h.do(http.MethodGet, "/admin/v1/users", finance, nil)
	assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)
}

func TestKYCQueueShowsWhatTheDecisionUnlocks(t *testing.T) {
	h := newHarness(t)
	c := h.newCustomer("Queue Person")
	sub := h.submitKYC(c.userID, 1)
	compliance := h.signIn(uniqueStaff(h, admin.RoleCompliance)).AccessToken

	rec := h.do(http.MethodGet, "/admin/v1/kyc/submissions", compliance, nil)
	h.check(http.MethodGet, "/admin/v1/kyc/submissions", rec)
	var waiting struct {
		Items []admin.KYCItem `json:"items"`
	}
	mustJSON(t, rec, &waiting)
	item, ok := findKYC(waiting.Items, sub)
	if !ok {
		t.Fatalf("submission not in the waiting queue: %s", rec.Body.String())
	}
	if item.Applicant.ID != c.userID || item.CurrentTier != 0 || item.TargetTier != 1 ||
		!item.TargetLimits.CanWithdraw || item.TargetLimits.PerTxnMinor != 2_500_000 {
		t.Fatalf("queue item=%+v", item)
	}

	approve := "/admin/v1/kyc/submissions/" + sub.String() + "/approve"
	rec = h.do(http.MethodPost, approve, compliance, map[string]string{"reason": "Looks right."})
	if rec.Code != http.StatusOK {
		t.Fatalf("approve: %d %s", rec.Code, rec.Body.String())
	}

	rec = h.do(http.MethodGet, "/admin/v1/kyc/submissions?queue=decided", compliance, nil)
	h.check(http.MethodGet, "/admin/v1/kyc/submissions", rec)
	var decided struct {
		Items []admin.KYCItem `json:"items"`
	}
	mustJSON(t, rec, &decided)
	item, ok = findKYC(decided.Items, sub)
	if !ok || item.Status != "approved" || item.ReviewerName == nil || item.Reason == nil {
		t.Fatalf("decided item=%+v ok=%v", item, ok)
	}

	rec = h.do(http.MethodGet, "/admin/v1/kyc/submissions?queue=everything", compliance, nil)
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")
}

// --- helpers ---

type testCustomer struct {
	userID   uuid.UUID
	walletID uuid.UUID
	phone    string
	name     string
}

// newCustomer registers and verifies a customer (which opens their wallet)
// and gives them a name the test can search for.
func (h *harness) newCustomer(name string) testCustomer {
	h.t.Helper()
	ctx := context.Background()
	c := testCustomer{phone: uniquePhone(), name: name}
	h.registerCustomer(c.phone)
	if err := h.pool.QueryRow(ctx, `
		UPDATE users SET display_name = $2 WHERE phone_e164 = $1 RETURNING id
	`, c.phone, name).Scan(&c.userID); err != nil {
		h.t.Fatal(err)
	}
	if err := h.pool.QueryRow(ctx, `SELECT id FROM wallets WHERE user_id = $1`, c.userID).Scan(&c.walletID); err != nil {
		h.t.Fatalf("customer wallet: %v", err)
	}
	return c
}

func (h *harness) submitKYC(userID uuid.UUID, tier int) uuid.UUID {
	h.t.Helper()
	id := uuid.Must(uuid.NewV7())
	if _, err := h.pool.Exec(context.Background(), `
		INSERT INTO kyc_submissions (id, user_id, target_tier, data, document_keys)
		VALUES ($1, $2, $3, '{"full_name": "Test Person", "date_of_birth": "1990-01-01", "national_id": "ET-1"}', '{kyc/front.jpg}')
	`, id, userID, tier); err != nil {
		h.t.Fatal(err)
	}
	return id
}

func (h *harness) tier(userID uuid.UUID) int {
	h.t.Helper()
	var tier int
	if err := h.pool.QueryRow(context.Background(), `SELECT kyc_tier FROM users WHERE id = $1`, userID).Scan(&tier); err != nil {
		h.t.Fatal(err)
	}
	return tier
}

func (h *harness) me(token string) admin.Profile {
	h.t.Helper()
	var p admin.Profile
	mustJSON(h.t, h.do(http.MethodGet, "/admin/v1/auth/me", token, nil), &p)
	return p
}

func assertSubset(t *testing.T, label string, got any, want map[string]any) {
	t.Helper()
	m, ok := got.(map[string]any)
	if !ok {
		t.Fatalf("%s: not an object: %v", label, got)
	}
	for k, v := range want {
		if m[k] != v {
			t.Fatalf("%s: %s=%v want %v (all: %v)", label, k, m[k], v, m)
		}
	}
}

func containsCustomer(items []admin.CustomerSummary, id uuid.UUID) bool {
	for _, c := range items {
		if c.ID == id {
			return true
		}
	}
	return false
}

func findKYC(items []admin.KYCItem, id uuid.UUID) (admin.KYCItem, bool) {
	for _, k := range items {
		if k.ID == id {
			return k, true
		}
	}
	return admin.KYCItem{}, false
}

func urlQuery(s string) string {
	return strings.NewReplacer("+", "%2B", " ", "%20").Replace(s)
}
