package integrity_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/integrity/integritydb"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
)

func TestDriftDetectsCorruptedCachedBalance(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()
	metrics.SetLedgerDriftAccounts(0)

	// Shared CI DB may already have system-account cache lag (ADR 0003).
	// Start from a clean slate, then corrupt exactly one account.
	syncAllAccountCaches(t, ctx, pool)

	acct, err := ledgerdb.New(pool).GetAccountByCode(ctx, ledger.CodeFeeRevenue)
	if err != nil {
		t.Fatalf("fee_revenue: %v", err)
	}
	before := acct.BalanceMinor
	corrupted := before + 1
	if _, err := pool.Exec(ctx, `
		UPDATE accounts SET balance_minor = $2 WHERE id = $1
	`, acct.ID, corrupted); err != nil {
		t.Fatalf("corrupt cache: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `
			UPDATE accounts SET balance_minor = $2 WHERE id = $1
		`, acct.ID, before)
		metrics.SetLedgerDriftAccounts(0)
	})

	result, err := (&integrity.DriftRunner{Pool: pool}).Run(ctx)
	if err != nil {
		t.Fatalf("drift: %v", err)
	}
	if result.Status != integrity.StatusMismatch {
		t.Fatalf("status=%q want mismatch", result.Status)
	}
	if result.DriftAccounts < 1 {
		t.Fatalf("drift_accounts=%d want >= 1", result.DriftAccounts)
	}
	if metrics.LedgerDriftAccountsValue() < 1 {
		t.Fatalf("%s=%d want >= 1", metrics.LedgerDriftAccounts, metrics.LedgerDriftAccountsValue())
	}

	found := false
	for _, m := range result.Mismatches {
		if m.Type != integrity.MismatchBalanceCache {
			continue
		}
		if m.AccountID == nil || *m.AccountID != acct.ID {
			continue
		}
		found = true
		if m.CachedMinor == nil || *m.CachedMinor != corrupted {
			t.Fatalf("cached=%v want %d", m.CachedMinor, corrupted)
		}
		if m.RecomputedMinor == nil || *m.RecomputedMinor != before {
			t.Fatalf("recomputed=%v want %d", m.RecomputedMinor, before)
		}
	}
	if !found {
		t.Fatalf("expected mismatch for fee_revenue; got %#v", result.Mismatches)
	}

	report, err := integritydb.New(pool).GetIntegrityReport(ctx, result.ReportID)
	if err != nil {
		t.Fatal(err)
	}
	if report.Status != integrity.StatusMismatch || report.Kind != integrity.KindDrift {
		t.Fatalf("report kind=%s status=%s", report.Kind, report.Status)
	}
	var lines []integrity.Mismatch
	if err := json.Unmarshal(report.Mismatches, &lines); err != nil {
		t.Fatal(err)
	}
	if len(lines) == 0 {
		t.Fatal("report mismatches empty")
	}

	// Job must never "heal" the cache — ops own the fix.
	after, err := ledgerdb.New(pool).GetAccountByID(ctx, acct.ID)
	if err != nil {
		t.Fatal(err)
	}
	if after.BalanceMinor != corrupted {
		t.Fatalf("balance was rewritten to %d; want still corrupted %d", after.BalanceMinor, corrupted)
	}
}

func TestDriftOKWhenCachesMatch(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()
	metrics.SetLedgerDriftAccounts(0)

	// Funding/transfer suites can leave hot system accounts lagged on purpose.
	// Align every cache to postings before asserting the happy path.
	syncAllAccountCaches(t, ctx, pool)

	result, err := (&integrity.DriftRunner{Pool: pool}).Run(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if result.Status != integrity.StatusOK {
		t.Fatalf("status=%q mismatches=%#v", result.Status, result.Mismatches)
	}
	if metrics.LedgerDriftAccountsValue() != 0 {
		t.Fatalf("metric=%d want 0", metrics.LedgerDriftAccountsValue())
	}
}

func syncAllAccountCaches(t *testing.T, ctx context.Context, pool *pgxpool.Pool) {
	t.Helper()
	rows, err := integritydb.New(pool).ListAccountBalancesWithRecompute(ctx)
	if err != nil {
		t.Fatalf("list balances: %v", err)
	}
	for _, row := range rows {
		if row.CachedMinor == row.RecomputedMinor {
			continue
		}
		if _, err := pool.Exec(ctx, `
			UPDATE accounts SET balance_minor = $2 WHERE id = $1
		`, row.ID, row.RecomputedMinor); err != nil {
			t.Fatalf("sync %s: %v", row.Code, err)
		}
	}
}
