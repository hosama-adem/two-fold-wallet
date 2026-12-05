package transfer

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/outbox"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
	"github.com/hosama-adem/twofold/backend/internal/transfer/transferdb"
)

const (
	statusFailed = "failed"
	actorStaff   = "staff"
	kindRequest  = "money_request"
)

// How a reviewer finishes a payment that is waiting in needs_review.
const (
	// SettleComplete posts the journal once and consumes the risk hold.
	SettleComplete = "complete"
	// SettleRefund releases the hold and fails the payment. No journal.
	SettleRefund = "refund"
)

// ErrHeldSettled means the payment is no longer needs_review, or its risk
// hold is no longer pending. Callers must treat it as "already decided" and
// post nothing.
var ErrHeldSettled = errors.New("transfer: held payment already settled")

// SettleHeld finishes one held payment inside the caller's transaction.
//
// Complete and refund are each exactly once: the transaction row is locked,
// and the status and hold updates match only needs_review / pending. A second
// call returns ErrHeldSettled. The customer-facing reason never says fraud.
func (s *Service) SettleHeld(ctx context.Context, tx pgx.Tx, transactionID uuid.UUID, effect string) (Transaction, error) {
	if tx == nil {
		return Transaction{}, httpx.Internal("Transfer transaction is required.")
	}
	if effect != SettleComplete && effect != SettleRefund {
		return Transaction{}, httpx.ValidationFailed("Choose release or return.")
	}
	if transactionID == uuid.Nil {
		return Transaction{}, httpx.NotFound("Held payment not found.")
	}

	q := transferdb.New(tx)
	row, err := q.LockTransaction(ctx, transactionID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Transaction{}, httpx.NotFound("Held payment not found.")
		}
		return Transaction{}, err
	}
	if row.Status != statusNeedsReview {
		return Transaction{}, ErrHeldSettled
	}
	if row.FromWalletID == nil || row.ToWalletID == nil {
		return Transaction{}, httpx.Internal("Held payment has no wallets.")
	}

	if _, err := lockWalletsOrdered(ctx, q, *row.FromWalletID, *row.ToWalletID); err != nil {
		return Transaction{}, err
	}

	hold, err := q.GetPendingRiskHold(ctx, &transactionID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Transaction{}, ErrHeldSettled
		}
		return Transaction{}, err
	}
	want, err := reservedAmount(row.Kind, row.AmountMinor, row.FeeMinor)
	if err != nil {
		return Transaction{}, err
	}
	if hold.AmountMinor != want || hold.Currency != row.Currency {
		return Transaction{}, httpx.Internal("The reserved amount does not match this payment.")
	}

	holdStatus := "released"
	toStatus := statusFailed
	reason := "review finished — amount returned"
	if effect == SettleComplete {
		holdStatus = "posted"
		toStatus = statusCompleted
		reason = "review finished — payment completed"
	}
	n, err := q.MarkRiskHold(ctx, transferdb.MarkRiskHoldParams{ID: hold.ID, Status: holdStatus})
	if err != nil {
		return Transaction{}, err
	}
	if n != 1 {
		return Transaction{}, ErrHeldSettled
	}

	if effect == SettleComplete {
		if err := postHeldJournal(ctx, tx, row); err != nil {
			return Transaction{}, err
		}
	}

	eventID, err := uuid.NewV7()
	if err != nil {
		return Transaction{}, fmt.Errorf("transfer: settle event id: %w", err)
	}
	if _, err := q.InsertTransactionEvent(ctx, transferdb.InsertTransactionEventParams{
		ID: eventID, TransactionID: row.ID,
		FromStatus: statusNeedsReview, ToStatus: toStatus,
		Reason: &reason, Actor: actorStaff,
	}); err != nil {
		return Transaction{}, fmt.Errorf("transfer: settle event: %w", err)
	}

	var settled transferdb.Transaction
	if effect == SettleComplete {
		settled, err = q.CompleteNeedsReview(ctx, row.ID)
	} else {
		settled, err = q.FailNeedsReview(ctx, row.ID)
	}
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Transaction{}, ErrHeldSettled
		}
		return Transaction{}, fmt.Errorf("transfer: settle status: %w", err)
	}
	if settled.Status != toStatus {
		return Transaction{}, httpx.Internal("Held payment did not settle.")
	}

	if effect == SettleComplete && s.outbox != nil {
		if _, err := s.outbox.Write(ctx, tx, outbox.TopicTransferCompleted, map[string]any{
			"transaction_id": settled.ID,
			"reference":      settled.Reference,
			"amount_minor":   settled.AmountMinor,
			"fee_minor":      settled.FeeMinor,
			"currency":       settled.Currency,
			"from_wallet_id": *row.FromWalletID,
			"to_wallet_id":   *row.ToWalletID,
		}); err != nil {
			return Transaction{}, err
		}
	}
	outcome := "refunded"
	if effect == SettleComplete {
		outcome = "completed"
	}
	metrics.RecordMoneyMovement(row.Kind, outcome)
	return transactionFrom(settled), nil
}

func reservedAmount(kind string, amount, fee int64) (int64, error) {
	switch kind {
	case kindMerchantPayment:
		if fee < 0 || (fee > 0 && fee >= amount) {
			return 0, httpx.Internal("Merchant fee must be below the amount.")
		}
		return amount, nil
	case kindP2P, kindRequest:
		sum, ok := addMinor(amount, fee)
		if !ok {
			return 0, httpx.Internal("Amount plus fee is out of range.")
		}
		return sum, nil
	default:
		return 0, httpx.Internal("This payment cannot be settled from review.")
	}
}

// postHeldJournal posts the same journal the original transfer would have
// posted. Wallets are already locked by SettleHeld.
func postHeldJournal(ctx context.Context, tx pgx.Tx, row transferdb.Transaction) error {
	fromAccount, toAccount, err := accountIDs(ctx, tx, *row.FromWalletID, *row.ToWalletID)
	if err != nil {
		return err
	}
	feeAccount, err := feeRevenueAccountID(ctx, tx)
	if err != nil && row.FeeMinor > 0 {
		return err
	}
	if row.FeeMinor == 0 {
		feeAccount = uuid.Nil
	}

	var journal ledger.Journal
	description := "P2P " + row.Reference
	switch row.Kind {
	case kindMerchantPayment:
		journal, err = buildMerchantJournal(fromAccount, toAccount, feeAccount, row.AmountMinor, row.FeeMinor, row.Currency)
		description = "Merchant " + row.Reference
	case kindP2P, kindRequest:
		journal, err = buildP2PJournal(fromAccount, toAccount, feeAccount, row.AmountMinor, row.FeeMinor, row.Currency)
	default:
		return httpx.Internal("This payment cannot be settled from review.")
	}
	if err != nil {
		return err
	}
	journal = journal.WithTransactionID(row.ID).WithDescription(description)
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		return err
	}
	return nil
}

func accountIDs(ctx context.Context, tx pgx.Tx, fromWallet, toWallet uuid.UUID) (uuid.UUID, uuid.UUID, error) {
	var fromAccount, toAccount uuid.UUID
	if err := tx.QueryRow(ctx, `SELECT account_id FROM wallets WHERE id = $1`, fromWallet).Scan(&fromAccount); err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("transfer: sender account: %w", err)
	}
	if err := tx.QueryRow(ctx, `SELECT account_id FROM wallets WHERE id = $1`, toWallet).Scan(&toAccount); err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("transfer: recipient account: %w", err)
	}
	return fromAccount, toAccount, nil
}
