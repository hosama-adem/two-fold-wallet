package admin_test

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/admin"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
)

// TestEveryJournalOnScreenAddsUpToZero is the Day 41 "done when". It moves
// real money (a top-up with its provider payment, a transfer, a reversal),
// opens every transaction the explorer lists, and adds up each journal's
// columns from the lines themselves, not from the totals the server sent.
func TestEveryJournalOnScreenAddsUpToZero(t *testing.T) {
	h := newHarness(t)
	almaz := h.newCustomer("Almaz Ledger")
	biruk := h.newCustomer("Biruk Ledger")
	finance := h.signIn(uniqueStaff(h, admin.RoleFinance))

	topUp, providerRef := h.topUp(almaz, 50_000)
	sent := h.send(almaz, biruk, 12_500)
	h.reverse(sent.ID)

	path := "/admin/v1/transactions?user_id=" + almaz.userID.String()
	rec := h.do(http.MethodGet, path, finance.AccessToken, nil)
	h.check(http.MethodGet, path, rec)
	if rec.Code != http.StatusOK {
		t.Fatalf("explorer status=%d body=%s", rec.Code, rec.Body.String())
	}
	var page admin.TxPage
	mustJSON(t, rec, &page)
	if len(page.Items) != 2 || page.NextCursor != nil {
		t.Fatalf("want Almaz's top-up and transfer on one page, got %d items cursor=%v", len(page.Items), page.NextCursor)
	}
	if page.Items[0].ID != sent.ID || page.Items[1].ID != topUp {
		t.Fatalf("not newest first: %v", page.Items)
	}
	if to := page.Items[0].To; to == nil || to.UserID != biruk.userID || to.DisplayName != biruk.name {
		t.Fatalf("transfer recipient = %+v", to)
	}
	if page.Items[1].From != nil {
		t.Fatalf("a top-up has no sending wallet: %+v", page.Items[1].From)
	}

	journals := 0
	for _, item := range page.Items {
		detail := h.transaction(finance.AccessToken, item.ID)
		if len(detail.Journals) == 0 {
			t.Fatalf("%s has no journal on screen", item.Reference)
		}
		for _, j := range detail.Journals {
			journals++
			var debits, credits int64
			for _, l := range j.Lines {
				switch {
				case l.DebitMinor != nil && l.CreditMinor == nil:
					debits += *l.DebitMinor
				case l.CreditMinor != nil && l.DebitMinor == nil:
					credits += *l.CreditMinor
				default:
					t.Fatalf("%s line %s is not in exactly one column", item.Reference, l.ID)
				}
			}
			if debits-credits != 0 || !j.Balanced {
				t.Fatalf("%s journal %s: debits %d credits %d balanced=%v", item.Reference, j.ID, debits, credits, j.Balanced)
			}
			if len(j.Totals) != 1 || j.Totals[0].DebitMinor != debits || j.Totals[0].CreditMinor != credits || j.Totals[0].NetMinor != 0 {
				t.Fatalf("%s journal %s totals %+v disagree with its lines", item.Reference, j.ID, j.Totals)
			}
		}
	}
	if journals != 3 {
		t.Fatalf("want 3 journals (top-up, transfer, reversal), saw %d", journals)
	}

	// The top-up shows the provider's side.
	up := h.transaction(finance.AccessToken, topUp)
	if up.ProviderPayment == nil || up.ProviderPayment.ProviderRef != providerRef || up.ProviderPayment.Status != "succeeded" {
		t.Fatalf("top-up provider payment = %+v", up.ProviderPayment)
	}
	wallet := up.Journals[0].Lines[1]
	if wallet.Account.OwnerUserID == nil || *wallet.Account.OwnerUserID != almaz.userID || wallet.BalanceAfterMinor == nil || *wallet.BalanceAfterMinor != 50_000 {
		t.Fatalf("top-up credit line = %+v", wallet)
	}
	if clearing := up.Journals[0].Lines[0]; clearing.Account.Code != ledger.CodeProviderClearingTelebirr || clearing.BalanceAfterMinor != nil {
		t.Fatalf("platform line should name the account and hide its running balance: %+v", clearing)
	}

	// The transfer shows the reversal pointing back at it.
	tr := h.transaction(finance.AccessToken, sent.ID)
	if tr.ProviderPayment != nil {
		t.Fatalf("a wallet-to-wallet transfer has no provider payment: %+v", tr.ProviderPayment)
	}
	original, reversal := tr.Journals[0], tr.Journals[1]
	if original.ReversedByJournalID == nil || *original.ReversedByJournalID != reversal.ID ||
		reversal.ReversesJournalID == nil || *reversal.ReversesJournalID != original.ID || reversal.Kind != "reversal" {
		t.Fatalf("reversal link missing: original=%+v reversal=%+v", original, reversal)
	}
}

func TestExplorerFindsByReferenceStatusKindAndDay(t *testing.T) {
	h := newHarness(t)
	selam := h.newCustomer("Selam Explorer")
	dawit := h.newCustomer("Dawit Explorer")
	finance := h.signIn(uniqueStaff(h, admin.RoleFinance))

	topUp, _ := h.topUp(selam, 30_000)
	sent := h.send(selam, dawit, 5_000)
	h.reverse(sent.ID)

	today := time.Now().In(addisZone(t)).Format(time.DateOnly)
	tomorrow := time.Now().In(addisZone(t)).AddDate(0, 0, 1).Format(time.DateOnly)
	user := "user_id=" + selam.userID.String()
	// Letters in the term keep it from also reading as part of a phone number.
	part := strings.ToLower(sent.Reference[:7])

	for _, tc := range []struct {
		name  string
		query string
		want  []uuid.UUID
	}{
		{"part of a reference", "q=" + part + "&" + user, []uuid.UUID{sent.ID}},
		{"whole reference", "q=" + sent.Reference, []uuid.UUID{sent.ID}},
		{"transaction id", "q=" + topUp.String(), []uuid.UUID{topUp}},
		{"the other side by name", "q=Dawit%20Explorer&" + user, []uuid.UUID{sent.ID}},
		{"status", "status=reversed&" + user, []uuid.UUID{sent.ID}},
		{"kind", "kind=top_up&" + user, []uuid.UUID{topUp}},
		{"today", "from=" + today + "&to=" + today + "&" + user, []uuid.UUID{sent.ID, topUp}},
		{"tomorrow", "from=" + tomorrow + "&" + user, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := "/admin/v1/transactions?" + tc.query
			rec := h.do(http.MethodGet, path, finance.AccessToken, nil)
			h.check(http.MethodGet, path, rec)
			var page admin.TxPage
			mustJSON(t, rec, &page)
			got := make([]uuid.UUID, 0, len(page.Items))
			for _, it := range page.Items {
				got = append(got, it.ID)
			}
			if fmt.Sprint(got) != fmt.Sprint(append([]uuid.UUID{}, tc.want...)) {
				t.Fatalf("got %v want %v", got, tc.want)
			}
		})
	}

	for _, bad := range []string{"status=lost", "kind=gift", "from=3/12/2026", "user_id=abebe", "cursor=%21%21", "from=" + tomorrow + "&to=" + today} {
		path := "/admin/v1/transactions?" + bad
		rec := h.do(http.MethodGet, path, finance.AccessToken, nil)
		h.check(http.MethodGet, path, rec)
		assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")
	}

	missing := "/admin/v1/transactions/" + uuid.NewString()
	rec := h.do(http.MethodGet, missing, finance.AccessToken, nil)
	h.check(http.MethodGet, missing, rec)
	assertProblem(t, rec, http.StatusNotFound, "not_found")
}

func TestOnlyFinanceOpensTheBooks(t *testing.T) {
	h := newHarness(t)
	for _, role := range []admin.Role{admin.RoleSupport, admin.RoleCompliance, admin.RoleAdmin} {
		s := h.signIn(uniqueStaff(h, role))
		for _, r := range []struct{ method, path string }{
			{http.MethodGet, "/admin/v1/transactions"},
			{http.MethodGet, "/admin/v1/transactions/" + uuid.NewString()},
			{http.MethodGet, "/admin/v1/integrity"},
			{http.MethodPost, "/admin/v1/integrity/checks"},
		} {
			rec := h.do(r.method, r.path, s.AccessToken, map[string]string{"kind": "drift"})
			h.check(r.method, r.path, rec)
			assertProblem(t, rec, http.StatusForbidden, admin.CodeForbidden)
		}
	}
}

// TestRunningTheDriftCheckWritesAnAuditedReport covers "run the check now":
// the report lands on the integrity page and the run is in the audit log.
func TestRunningTheDriftCheckWritesAnAuditedReport(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	finance := h.signIn(uniqueStaff(h, admin.RoleFinance))
	me := h.me(finance.AccessToken)

	rec := h.do(http.MethodPost, "/admin/v1/integrity/checks", finance.AccessToken, map[string]string{"kind": "drift"})
	h.check(http.MethodPost, "/admin/v1/integrity/checks", rec)
	if rec.Code != http.StatusOK {
		t.Fatalf("run status=%d body=%s", rec.Code, rec.Body.String())
	}
	var run admin.CheckRun
	mustJSON(t, rec, &run)
	if run.Report.Kind != "drift" || run.Report.AccountsChecked == 0 || run.Report.MismatchCount != len(run.Report.Mismatches) {
		t.Fatalf("report = %+v", run.Report)
	}

	rec = h.do(http.MethodGet, "/admin/v1/integrity", finance.AccessToken, nil)
	h.check(http.MethodGet, "/admin/v1/integrity", rec)
	var overview admin.IntegrityOverview
	mustJSON(t, rec, &overview)
	if overview.Drift == nil || overview.Drift.ID != run.Report.ID {
		t.Fatalf("latest drift = %+v, want %s", overview.Drift, run.Report.ID)
	}
	if fmt.Sprint(overview.Runnable) != "[drift]" {
		t.Fatalf("runnable = %v", overview.Runnable)
	}
	if len(overview.Recent) == 0 || overview.Recent[0].ID != run.Report.ID {
		t.Fatalf("recent does not start with the new report: %+v", overview.Recent)
	}

	var actor uuid.UUID
	var action, target string
	if err := h.pool.QueryRow(ctx, `
		SELECT actor_staff_id, action, target_id::text FROM audit_logs WHERE id = $1
	`, run.AuditID).Scan(&actor, &action, &target); err != nil {
		t.Fatalf("audit row: %v", err)
	}
	if actor != me.ID || action != admin.ActionIntegrityCheckRun || target != run.Report.ID.String() {
		t.Fatalf("audit = %s %s %s", actor, action, target)
	}

	rec = h.do(http.MethodPost, "/admin/v1/integrity/checks", finance.AccessToken, map[string]string{"kind": "settlement"})
	h.check(http.MethodPost, "/admin/v1/integrity/checks", rec)
	assertProblem(t, rec, http.StatusServiceUnavailable, admin.CodeCheckUnavailable)

	rec = h.do(http.MethodPost, "/admin/v1/integrity/checks", finance.AccessToken, map[string]string{"kind": "everything"})
	h.check(http.MethodPost, "/admin/v1/integrity/checks", rec)
	assertProblem(t, rec, http.StatusUnprocessableEntity, "validation_failed")
}

// --- money helpers ---

// topUp books a settled top-up the way funding does: a transaction, the
// provider's payment, and a journal from clearing into the wallet.
func (h *harness) topUp(c testCustomer, amount int64) (uuid.UUID, string) {
	h.t.Helper()
	ctx := context.Background()
	txID := uuid.Must(uuid.NewV7())
	suffix := strings.ToUpper(strings.ReplaceAll(uuid.NewString(), "-", ""))
	reference := "TU-" + suffix[:4] + "-" + suffix[4:8]
	providerRef := "sim_" + strings.ToLower(suffix[8:20])

	tx, err := h.pool.Begin(ctx)
	if err != nil {
		h.t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
		INSERT INTO transactions (id, reference, kind, status, initiator_user_id, to_wallet_id, amount_minor, currency, completed_at)
		VALUES ($1, $2, 'top_up', 'completed', $3, $4, $5, 'ETB', now())
	`, txID, reference, c.userID, c.walletID, amount); err != nil {
		h.t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO provider_payments (id, transaction_id, provider, direction, provider_ref, status, amount_minor, currency)
		VALUES ($1, $2, 'simulator', 'collection', $3, 'succeeded', $4, 'ETB')
	`, uuid.Must(uuid.NewV7()), txID, providerRef, amount); err != nil {
		h.t.Fatal(err)
	}
	clearing, err := ledgerdb.New(tx).GetAccountByCode(ctx, ledger.CodeProviderClearingTelebirr)
	if err != nil {
		h.t.Fatal(err)
	}
	var account uuid.UUID
	if err := tx.QueryRow(ctx, `SELECT account_id FROM wallets WHERE id = $1`, c.walletID).Scan(&account); err != nil {
		h.t.Fatal(err)
	}
	money, err := ledger.NewMoney(amount, ledger.CurrencyETB)
	if err != nil {
		h.t.Fatal(err)
	}
	debit, err := ledger.NewLine(clearing.ID, ledger.Debit, money)
	if err != nil {
		h.t.Fatal(err)
	}
	credit, err := ledger.NewLine(account, ledger.Credit, money)
	if err != nil {
		h.t.Fatal(err)
	}
	journal, err := ledger.NewJournal(ledger.KindTopUp, []ledger.Line{debit, credit})
	if err != nil {
		h.t.Fatal(err)
	}
	if _, err := ledger.Post(ctx, tx, journal.WithTransactionID(txID)); err != nil {
		h.t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		h.t.Fatal(err)
	}
	return txID, providerRef
}

// send moves money between two customers through the real transfer service.
func (h *harness) send(from, to testCustomer, amount int64) transfer.Transaction {
	h.t.Helper()
	ctx := context.Background()
	svc := transfer.NewService(h.pool)
	quote, err := svc.Preview(ctx, transfer.PreviewRequest{
		SenderUserID: from.userID, RecipientQuery: to.phone, AmountMinor: amount, Currency: ledger.CurrencyETB,
	})
	if err != nil {
		h.t.Fatalf("preview: %v", err)
	}
	out, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID: from.userID, RecipientUserID: to.userID, AmountMinor: amount,
		Currency: ledger.CurrencyETB, ExpectedFeeMinor: quote.FeeMinor,
	})
	if err != nil {
		h.t.Fatalf("transfer: %v", err)
	}
	return out.Transaction
}

// reverse posts the mirror journal for a transaction and marks it reversed.
func (h *harness) reverse(txID uuid.UUID) {
	h.t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		h.t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var journalID uuid.UUID
	if err := tx.QueryRow(ctx, `SELECT id FROM journal_entries WHERE transaction_id = $1`, txID).Scan(&journalID); err != nil {
		h.t.Fatal(err)
	}
	if _, err := ledger.Reverse(ctx, tx, journalID, "explorer test reversal"); err != nil {
		h.t.Fatalf("reverse: %v", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE transactions SET status = 'reversed' WHERE id = $1`, txID); err != nil {
		h.t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		h.t.Fatal(err)
	}
}

func (h *harness) transaction(token string, id uuid.UUID) admin.TxDetail {
	h.t.Helper()
	path := "/admin/v1/transactions/" + id.String()
	rec := h.do(http.MethodGet, path, token, nil)
	h.check(http.MethodGet, path, rec)
	if rec.Code != http.StatusOK {
		h.t.Fatalf("detail status=%d body=%s", rec.Code, rec.Body.String())
	}
	var d admin.TxDetail
	mustJSON(h.t, rec, &d)
	return d
}

func addisZone(t *testing.T) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation("Africa/Addis_Ababa")
	if err != nil {
		return time.FixedZone("EAT", 3*60*60)
	}
	return loc
}
