package integrity_test

import (
	"context"
	"crypto/rand"
	"fmt"
	"math/big"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
)

type fakeSettlementSource struct {
	report integrity.SettlementReport
	err    error
}

func (f fakeSettlementSource) FetchDailySettlement(_ context.Context, _ time.Time) (integrity.SettlementReport, error) {
	return f.report, f.err
}

func TestSettlementReportsUnmatchedProviderRef(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()

	day := time.Date(2026, 11, 27, 12, 0, 0, 0, time.FixedZone("EAT", 3*60*60))
	refBooks := "sim_books_only_" + uuid.NewString()[:8]
	refRail := "sim_rail_only_" + uuid.NewString()[:8]

	seedProviderPayment(t, ctx, pool, "simulator", refBooks, "collection", "succeeded", 5_000, day)

	src := fakeSettlementSource{report: integrity.SettlementReport{
		Provider: "simulator",
		Date:     "2026-11-27",
		Lines: []integrity.SettlementLine{{
			ProviderRef: refRail,
			Direction:   "collection",
			Status:      "succeeded",
			AmountMinor: 5_000,
			Currency:    "ETB",
		}},
	}}

	result, err := (&integrity.SettlementRunner{
		Pool:     pool,
		Source:   src,
		Provider: "simulator",
		Now:      func() time.Time { return day },
	}).RunForDay(ctx, day)
	if err != nil {
		t.Fatalf("settlement: %v", err)
	}
	if result.Status != integrity.StatusMismatch {
		t.Fatalf("status=%q want mismatch", result.Status)
	}

	var missingBooks, missingRail bool
	for _, m := range result.Mismatches {
		switch m.Type {
		case integrity.MismatchMissingInBooks:
			if m.ProviderRef == refRail {
				missingBooks = true
			}
		case integrity.MismatchMissingInRail:
			if m.ProviderRef == refBooks {
				missingRail = true
			}
		}
	}
	if !missingBooks || !missingRail {
		t.Fatalf("want both sides unmatched; got %#v", result.Mismatches)
	}
}

func TestSettlementOKWhenLinesMatch(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()

	day := time.Date(2026, 11, 26, 15, 0, 0, 0, time.FixedZone("EAT", 3*60*60))
	ref := "sim_match_" + uuid.NewString()[:8]
	seedProviderPayment(t, ctx, pool, "simulator", ref, "payout", "succeeded", 2_500, day)

	src := fakeSettlementSource{report: integrity.SettlementReport{
		Provider: "simulator",
		Date:     "2026-11-26",
		Lines: []integrity.SettlementLine{{
			ProviderRef: ref,
			Direction:   "payout",
			Status:      "succeeded",
			AmountMinor: 2_500,
			Currency:    "ETB",
		}},
	}}

	result, err := (&integrity.SettlementRunner{
		Pool:     pool,
		Source:   src,
		Provider: "simulator",
		Now:      func() time.Time { return day },
	}).RunForDay(ctx, day)
	if err != nil {
		t.Fatal(err)
	}
	if result.Status != integrity.StatusOK {
		t.Fatalf("status=%q mismatches=%#v", result.Status, result.Mismatches)
	}
}

func seedProviderPayment(
	t *testing.T,
	ctx context.Context,
	pool *pgxpool.Pool,
	provider, ref, direction, status string,
	amount int64,
	at time.Time,
) {
	t.Helper()
	userID := uuid.Must(uuid.NewV7())
	n, err := rand.Int(rand.Reader, big.NewInt(100_000_000))
	if err != nil {
		t.Fatal(err)
	}
	phone := fmt.Sprintf("+2519%08d", n.Int64())
	if _, err := pool.Exec(ctx, `
		INSERT INTO users (id, phone_e164, display_name, password_hash)
		VALUES ($1, $2, 'Integrity', 'test-hash')
	`, userID, phone); err != nil {
		t.Fatalf("user: %v", err)
	}

	txnID := uuid.Must(uuid.NewV7())
	if _, err := pool.Exec(ctx, `
		INSERT INTO transactions (
			id, reference, kind, status, amount_minor, currency,
			initiator_user_id
		) VALUES (
			$1, $2, 'top_up', 'completed', $3, 'ETB', $4
		)
	`, txnID, "TU-"+ref, amount, userID); err != nil {
		t.Fatalf("txn: %v", err)
	}

	payID := uuid.Must(uuid.NewV7())
	if _, err := pool.Exec(ctx, `
		INSERT INTO provider_payments (
			id, transaction_id, provider, direction, provider_ref, status,
			amount_minor, currency, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, 'ETB', $8, $8
		)
	`, payID, txnID, provider, direction, ref, status, amount, at.UTC()); err != nil {
		t.Fatalf("provider_payment: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM provider_payments WHERE id = $1`, payID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM transactions WHERE id = $1`, txnID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID)
	})
}
