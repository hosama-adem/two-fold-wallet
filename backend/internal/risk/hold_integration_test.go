package risk_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/platform/database/testutil"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/risk"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
)

// TestHoldReservesWithoutPosting is the Day 43 wiring check: a spike amount
// creates needs_review, a risk hold, and a flag — and posts no journal.
func TestHoldReservesWithoutPosting(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()

	sender := seedUser(t, ctx, pool, "Risk Sender")
	recipient := seedUser(t, ctx, pool, "Risk Recipient")
	fund(t, ctx, pool, sender.accountID, 1_000_000)

	// Device looks established, and a low median trips the amount-spike rule.
	if _, err := pool.Exec(ctx, `
		INSERT INTO sessions (id, user_id, family_id, refresh_hash, user_agent, expires_at, created_at)
		VALUES ($1, $2, $3, $4, 'old-device', now() + interval '30 days', now() - interval '48 hours')
	`, uuid.Must(uuid.NewV7()), sender.userID, uuid.Must(uuid.NewV7()), "hash-"+uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		send(t, ctx, pool, sender, recipient, 20_000, "old-device")
	}

	cfg := risk.DefaultConfig()
	engine := risk.NewService(pool, cfg).WithLog(slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc := transfer.NewService(pool).WithRisk(engine)

	quote, err := svc.Preview(ctx, transfer.PreviewRequest{
		SenderUserID: sender.userID, RecipientQuery: recipient.phone,
		AmountMinor: 250_000, Currency: ledger.CurrencyETB,
	})
	if err != nil {
		t.Fatalf("preview: %v", err)
	}
	out, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID:      sender.userID,
		RecipientUserID:   recipient.userID,
		AmountMinor:       250_000,
		Currency:          ledger.CurrencyETB,
		ExpectedFeeMinor:  quote.FeeMinor,
		DeviceFingerprint: "old-device",
	})
	if err != nil {
		t.Fatalf("transfer: %v", err)
	}
	if out.Transaction.Status != "needs_review" {
		t.Fatalf("status=%s want needs_review", out.Transaction.Status)
	}

	var holds int
	if err := pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM wallet_holds
		WHERE transaction_id = $1 AND kind = 'risk' AND status = 'pending'
	`, out.Transaction.ID).Scan(&holds); err != nil || holds != 1 {
		t.Fatalf("holds=%d err=%v", holds, err)
	}

	var journals int
	if err := pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM journal_entries WHERE transaction_id = $1
	`, out.Transaction.ID).Scan(&journals); err != nil || journals != 0 {
		t.Fatalf("journals=%d err=%v (hold must not post)", journals, err)
	}

	var outcome string
	var flags int
	if err := pool.QueryRow(ctx, `
		SELECT d.outcome, (SELECT COUNT(*) FROM risk_flags f WHERE f.decision_id = d.id)
		FROM risk_decisions d WHERE d.transaction_id = $1
	`, out.Transaction.ID).Scan(&outcome, &flags); err != nil {
		t.Fatal(err)
	}
	if outcome != "hold" || flags != 1 {
		t.Fatalf("outcome=%s flags=%d", outcome, flags)
	}

	var available, held int64
	if err := pool.QueryRow(ctx, `
		SELECT available_minor, held_minor FROM wallet_balances WHERE wallet_id = $1
	`, sender.walletID).Scan(&available, &held); err != nil {
		t.Fatal(err)
	}
	if held != 250_000+quote.FeeMinor {
		t.Fatalf("held=%d want %d", held, 250_000+quote.FeeMinor)
	}
	if available <= 0 {
		t.Fatalf("available=%d — hold should leave some balance", available)
	}
}

// TestSettleHeldCompletesOnce is the Day 44 money check: release posts one
// journal, and a second release posts nothing.
func TestSettleHeldCompletesOnce(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()

	sender := seedUser(t, ctx, pool, "Settle Sender")
	recipient := seedUser(t, ctx, pool, "Settle Recipient")
	fund(t, ctx, pool, sender.accountID, 1_000_000)
	if _, err := pool.Exec(ctx, `
		INSERT INTO sessions (id, user_id, family_id, refresh_hash, user_agent, expires_at, created_at)
		VALUES ($1, $2, $3, $4, 'old-device', now() + interval '30 days', now() - interval '48 hours')
	`, uuid.Must(uuid.NewV7()), sender.userID, uuid.Must(uuid.NewV7()), "hash-"+uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		send(t, ctx, pool, sender, recipient, 20_000, "old-device")
	}

	engine := risk.NewService(pool, risk.DefaultConfig()).WithLog(slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc := transfer.NewService(pool).WithRisk(engine)
	quote, err := svc.Preview(ctx, transfer.PreviewRequest{
		SenderUserID: sender.userID, RecipientQuery: recipient.phone,
		AmountMinor: 250_000, Currency: ledger.CurrencyETB,
	})
	if err != nil {
		t.Fatal(err)
	}
	out, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID: sender.userID, RecipientUserID: recipient.userID,
		AmountMinor: 250_000, Currency: ledger.CurrencyETB,
		ExpectedFeeMinor: quote.FeeMinor, DeviceFingerprint: "old-device",
	})
	if err != nil {
		t.Fatal(err)
	}

	var beforeLedger int64
	if err := pool.QueryRow(ctx, `
		SELECT ledger_balance_minor FROM wallet_balances WHERE wallet_id = $1
	`, sender.walletID).Scan(&beforeLedger); err != nil {
		t.Fatal(err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	settled, err := svc.SettleHeld(ctx, tx, out.Transaction.ID, transfer.SettleComplete)
	if err != nil {
		_ = tx.Rollback(ctx)
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if settled.Status != "completed" {
		t.Fatalf("status=%s", settled.Status)
	}

	again, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, err = svc.SettleHeld(ctx, again, out.Transaction.ID, transfer.SettleComplete)
	_ = again.Rollback(ctx)
	if !errors.Is(err, transfer.ErrHeldSettled) {
		t.Fatalf("second settle err=%v want ErrHeldSettled", err)
	}

	var journals int
	var status, holdStatus string
	var ledgerBal, held int64
	if err := pool.QueryRow(ctx, `
		SELECT
			(SELECT COUNT(*) FROM journal_entries WHERE transaction_id = $1),
			(SELECT status FROM transactions WHERE id = $1),
			(SELECT status FROM wallet_holds WHERE transaction_id = $1 AND kind = 'risk'),
			(SELECT ledger_balance_minor FROM wallet_balances WHERE wallet_id = $2),
			(SELECT held_minor FROM wallet_balances WHERE wallet_id = $2)
	`, out.Transaction.ID, sender.walletID).Scan(&journals, &status, &holdStatus, &ledgerBal, &held); err != nil {
		t.Fatal(err)
	}
	if journals != 1 || status != "completed" || holdStatus != "posted" || held != 0 {
		t.Fatalf("journals=%d status=%s hold=%s held=%d", journals, status, holdStatus, held)
	}
	debit := int64(250_000) + quote.FeeMinor
	if ledgerBal != beforeLedger-debit {
		t.Fatalf("ledger=%d want %d", ledgerBal, beforeLedger-debit)
	}

	var reason string
	if err := pool.QueryRow(ctx, `
		SELECT reason FROM transaction_events
		WHERE transaction_id = $1 AND to_status = 'completed'
	`, out.Transaction.ID).Scan(&reason); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(strings.ToLower(reason), "fraud") {
		t.Fatalf("customer-adjacent reason says fraud: %q", reason)
	}
}

// TestBlockLeavesADecision ensures a frozen recipient is refused and the
// decision row survives the rolled-back payment transaction.
func TestBlockLeavesADecision(t *testing.T) {
	if testing.Short() {
		t.Skip("integration")
	}
	pool := testutil.Postgres(t)
	ctx := context.Background()

	sender := seedUser(t, ctx, pool, "Block Sender")
	recipient := seedUser(t, ctx, pool, "Block Recipient")
	fund(t, ctx, pool, sender.accountID, 500_000)
	if _, err := pool.Exec(ctx, `
		UPDATE wallets SET status = 'frozen', freeze_mode = 'full', frozen_reason = 'test freeze'
		WHERE id = $1
	`, recipient.walletID); err != nil {
		t.Fatal(err)
	}

	engine := risk.NewService(pool, risk.DefaultConfig()).WithLog(slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc := transfer.NewService(pool).WithRisk(engine)

	_, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID: sender.userID, RecipientUserID: recipient.userID,
		AmountMinor: 10_000, Currency: ledger.CurrencyETB, ExpectedFeeMinor: 0,
		DeviceFingerprint: "phone",
	})
	if err == nil {
		t.Fatal("expected risk block")
	}
	if he, ok := err.(*httpx.Error); !ok || he.Code != risk.CodeBlocked {
		t.Fatalf("err=%v want risk_blocked", err)
	}

	var completed int
	if err := pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM transactions t
		JOIN wallets w ON w.id = t.from_wallet_id
		WHERE w.user_id = $1 AND t.status = 'completed'
	`, sender.userID).Scan(&completed); err != nil || completed != 0 {
		t.Fatalf("completed=%d err=%v", completed, err)
	}

	// Decision commits on its own short tx so the block still leaves a trail.
	var outcome string
	if err := pool.QueryRow(ctx, `
		SELECT outcome FROM risk_decisions
		WHERE user_id = $1 AND recipient_user_id = $2
		ORDER BY created_at DESC LIMIT 1
	`, sender.userID, recipient.userID).Scan(&outcome); err != nil || outcome != "block" {
		t.Fatalf("outcome=%q err=%v", outcome, err)
	}
}

type testUser struct {
	userID, walletID, accountID uuid.UUID
	phone                       string
}

func seedUser(t *testing.T, ctx context.Context, pool *pgxpool.Pool, name string) testUser {
	t.Helper()
	userID := uuid.Must(uuid.NewV7())
	accountID := uuid.Must(uuid.NewV7())
	walletID := uuid.Must(uuid.NewV7())
	n, err := rand.Int(rand.Reader, big.NewInt(100_000_000))
	if err != nil {
		t.Fatal(err)
	}
	phone := fmt.Sprintf("+2519%08d", n.Int64())
	if _, err := pool.Exec(ctx, `
		INSERT INTO users (id, phone_e164, display_name, password_hash, status, phone_verified_at, kyc_tier)
		VALUES ($1, $2, $3, 'test-hash', 'active', now(), 1)
	`, userID, phone, name); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO accounts (id, code, type, normal_balance, currency, owner_user_id)
		VALUES ($1, $2, 'liability', 'credit', 'ETB', $3)
	`, accountID, "wallet:"+userID.String(), userID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO wallets (id, user_id, account_id, currency, status)
		VALUES ($1, $2, $3, 'ETB', 'active')
	`, walletID, userID, accountID); err != nil {
		t.Fatal(err)
	}
	return testUser{userID: userID, walletID: walletID, accountID: accountID, phone: phone}
}

func fund(t *testing.T, ctx context.Context, pool *pgxpool.Pool, account uuid.UUID, amount int64) {
	t.Helper()
	clearing, err := ledgerdb.New(pool).GetAccountByCode(ctx, ledger.CodeProviderClearingTelebirr)
	if err != nil {
		t.Fatal(err)
	}
	money, err := ledger.NewMoney(amount, ledger.CurrencyETB)
	if err != nil {
		t.Fatal(err)
	}
	debit, err := ledger.NewLine(clearing.ID, ledger.Debit, money)
	if err != nil {
		t.Fatal(err)
	}
	credit, err := ledger.NewLine(account, ledger.Credit, money)
	if err != nil {
		t.Fatal(err)
	}
	journal, err := ledger.NewJournal(ledger.KindTopUp, []ledger.Line{debit, credit})
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func send(t *testing.T, ctx context.Context, pool *pgxpool.Pool, from, to testUser, amount int64, device string) {
	t.Helper()
	svc := transfer.NewService(pool) // no risk — seed history only
	// Fee may be non-zero; preview first.
	quote, err := svc.Preview(ctx, transfer.PreviewRequest{
		SenderUserID: from.userID, RecipientQuery: to.phone,
		AmountMinor: amount, Currency: ledger.CurrencyETB,
	})
	if err != nil {
		t.Fatalf("preview: %v", err)
	}
	if _, err := svc.Transfer(ctx, transfer.Request{
		SenderUserID: from.userID, RecipientUserID: to.userID,
		AmountMinor: amount, Currency: ledger.CurrencyETB,
		ExpectedFeeMinor: quote.FeeMinor, DeviceFingerprint: device,
	}); err != nil {
		t.Fatalf("seed send: %v", err)
	}
}
