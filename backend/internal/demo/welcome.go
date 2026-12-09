package demo

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
	"github.com/hosama-adem/twofold/backend/internal/transfer/transferdb"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

// welcomeKey is shared by every new visitor. The unique index is per initiator,
// so one user cannot be credited twice and two users do not collide.
const welcomeKey = "00000000-0000-4000-8000-000000000000"

// Welcome credits a new demo wallet with a real top-up journal.
// AmountMinor 0 uses WelcomeMinor (500.00 ETB).
type Welcome struct {
	AmountMinor int64
}

// Fund posts the welcome top-up inside the caller's transaction (phone verify).
func (w Welcome) Fund(ctx context.Context, tx pgx.Tx, userID uuid.UUID, opened wallet.Opened) error {
	if tx == nil {
		return fmt.Errorf("demo: welcome fund requires a transaction")
	}
	amount := w.AmountMinor
	if amount <= 0 {
		amount = WelcomeMinor
	}

	var exists bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM transactions
			WHERE initiator_user_id = $1 AND idempotency_key = $2
		)
	`, userID, welcomeKey).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return nil
	}

	clearing, err := ledgerdb.New(tx).GetAccountByCode(ctx, ledger.CodeProviderClearingTelebirr)
	if err != nil {
		return fmt.Errorf("demo: welcome clearing: %w", err)
	}
	ref, err := transfer.NewReference()
	if err != nil {
		return err
	}
	txID, err := uuid.NewV7()
	if err != nil {
		return err
	}
	note := "Welcome to the demo"
	key := welcomeKey
	walletID := opened.WalletID
	q := transferdb.New(tx)
	if _, err := q.InsertTransaction(ctx, transferdb.InsertTransactionParams{
		ID:              txID,
		Reference:       ref,
		Kind:            KindTopUp,
		Status:          "pending",
		InitiatorUserID: &userID,
		ToWalletID:      &walletID,
		AmountMinor:     amount,
		FeeMinor:        0,
		Currency:        ledger.CurrencyETB,
		Note:            &note,
		IdempotencyKey:  &key,
	}); err != nil {
		if isUnique(err) {
			return nil
		}
		return fmt.Errorf("demo: welcome transaction: %w", err)
	}

	journal, err := twoLine(ledger.KindTopUp, clearing.ID, opened.AccountID, amount)
	if err != nil {
		return err
	}
	journal = journal.WithTransactionID(txID).WithDescription(note)
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		return fmt.Errorf("demo: welcome journal: %w", err)
	}

	eventID, err := uuid.NewV7()
	if err != nil {
		return err
	}
	reason := "demo welcome"
	if _, err := q.InsertTransactionEvent(ctx, transferdb.InsertTransactionEventParams{
		ID:            eventID,
		TransactionID: txID,
		FromStatus:    "pending",
		ToStatus:      "completed",
		Reason:        &reason,
		Actor:         "system",
	}); err != nil {
		return err
	}
	if _, err := q.CompleteTransaction(ctx, txID); err != nil {
		return fmt.Errorf("demo: welcome complete: %w", err)
	}
	return nil
}
