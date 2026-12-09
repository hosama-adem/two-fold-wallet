package demo_test

import (
	"context"
	"testing"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/demo"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
)

func TestSeedDemoIsIdempotentAndBalanced(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 9, 15, 0, 0, 0, time.UTC)

	first, err := demo.Run(ctx, pool, now)
	if err != nil {
		t.Fatal(err)
	}
	second, err := demo.Run(ctx, pool, now)
	if err != nil {
		t.Fatal(err)
	}
	want := len(demo.History())
	if first.Posted+first.Skipped != want {
		t.Fatalf("first posted %d skipped %d, want %d movements", first.Posted, first.Skipped, want)
	}
	if second.Posted != 0 || second.Skipped != want {
		t.Fatalf("second posted %d skipped %d, want 0 posted and %d skipped", second.Posted, second.Skipped, want)
	}
	if second.Newest.Sub(second.Oldest) < 27*24*time.Hour {
		t.Fatalf("window %s .. %s", second.Oldest, second.Newest)
	}

	var shops int
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FROM merchants WHERE code IN ('T0M0CA11', 'SH0A2211')
	`).Scan(&shops); err != nil {
		t.Fatal(err)
	}
	if shops != 2 {
		t.Fatalf("shops = %d", shops)
	}

	var cached, recomputed int64
	if err := pool.QueryRow(ctx, `
		SELECT a.balance_minor,
		       COALESCE(SUM(
		           CASE
		               WHEN p.direction = a.normal_balance THEN p.amount_minor
		               ELSE -p.amount_minor
		           END
		       ), 0)
		FROM accounts a
		LEFT JOIN postings p ON p.account_id = a.id
		JOIN users u ON u.id = a.owner_user_id
		WHERE u.phone_e164 = $1
		GROUP BY a.id, a.balance_minor
	`, demo.PhoneHana).Scan(&cached, &recomputed); err != nil {
		t.Fatal(err)
	}
	if cached != recomputed || cached <= 0 {
		t.Fatalf("hana cache %d recomputed %d", cached, recomputed)
	}

	var oldest, newest time.Time
	if err := pool.QueryRow(ctx, `
		SELECT min(t.created_at), max(t.created_at)
		FROM transactions t
		JOIN users u ON u.id = t.initiator_user_id
		WHERE u.phone_e164 = $1
	`, demo.PhoneHana).Scan(&oldest, &newest); err != nil {
		t.Fatal(err)
	}
	if newest.Sub(oldest) < 27*24*time.Hour {
		t.Fatalf("hana activity %s .. %s", oldest, newest)
	}
}

func TestRefuseProduction(t *testing.T) {
	if err := demo.RefuseProduction("production"); err == nil {
		t.Fatal("expected refusal")
	}
	if err := demo.RefuseProduction(" Production "); err == nil {
		t.Fatal("expected refusal")
	}
	if err := demo.RefuseProduction("demo"); err != nil {
		t.Fatal(err)
	}
	if err := demo.RefuseProduction("development"); err != nil {
		t.Fatal(err)
	}
}
