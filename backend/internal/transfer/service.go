package transfer

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/fee"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/limit"
	"github.com/hosama-adem/twofold/backend/internal/outbox"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
	"github.com/hosama-adem/twofold/backend/internal/risk"
	"github.com/hosama-adem/twofold/backend/internal/transfer/transferdb"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

const (
	kindP2P             = "p2p"
	kindMerchantPayment = "merchant_payment"
	statusPending       = "pending"
	statusNeedsReview   = "needs_review"
	statusCompleted     = "completed"
	actorUser           = "user"
	actorSystem         = "system"
	maxNoteRunes        = 140
	maxReferenceTries   = 8
)

// Service posts peer-to-peer transfers.
type Service struct {
	pool   *pgxpool.Pool
	fees   *fee.Service
	outbox *outbox.Writer
	risk   *risk.Service
}

// NewService builds a transfer service on a pgx pool.
func NewService(pool *pgxpool.Pool) *Service {
	return &Service{
		pool:   pool,
		fees:   fee.NewService(pool),
		outbox: outbox.NewWriter(),
	}
}

// WithRisk attaches the risk engine. Without it, payments skip scoring
// (tests that do not care about risk keep working).
func (s *Service) WithRisk(r *risk.Service) *Service {
	s.risk = r
	return s
}

// Request is a validated send intent.
// Set RecipientUserID to skip phone/@handle lookup (money-request pay).
// Otherwise RecipientQuery must be a phone or @handle.
type Request struct {
	SenderUserID     uuid.UUID
	RecipientQuery   string
	RecipientUserID  uuid.UUID
	AmountMinor      int64
	Currency         string
	Note             string
	ExpectedFeeMinor int64
	IdempotencyKey   string
	// DeviceFingerprint is usually the User-Agent. Risk uses it for the
	// new-device rule.
	DeviceFingerprint string
}

// Result is the completed transfer the API returns.
type Result struct {
	Transaction Transaction `json:"transaction"`
}

// Transaction is the customer-facing money movement record.
type Transaction struct {
	ID             uuid.UUID  `json:"id"`
	Reference      string     `json:"reference"`
	Kind           string     `json:"kind"`
	Status         string     `json:"status"`
	AmountMinor    int64      `json:"amount_minor"`
	FeeMinor       int64      `json:"fee_minor"`
	Currency       string     `json:"currency"`
	Note           *string    `json:"note,omitempty"`
	FromWalletID   uuid.UUID  `json:"from_wallet_id"`
	ToWalletID     uuid.UUID  `json:"to_wallet_id"`
	CreatedAt      time.Time  `json:"created_at"`
	CompletedAt    *time.Time `json:"completed_at,omitempty"`
	IdempotencyKey *string    `json:"idempotency_key,omitempty"`
}

// PreviewRequest is a dry-run send quote.
type PreviewRequest struct {
	SenderUserID   uuid.UUID
	RecipientQuery string
	AmountMinor    int64
	Currency       string
}

// PreviewResult is what the confirm screen shows. No money moves.
type PreviewResult struct {
	AmountMinor     int64            `json:"amount_minor"`
	FeeMinor        int64            `json:"fee_minor"`
	TotalDebitMinor int64            `json:"total_debit_minor"`
	Currency        string           `json:"currency"`
	Recipient       PreviewRecipient `json:"recipient"`
}

// PreviewRecipient is the identity card on the confirm screen.
type PreviewRecipient struct {
	DisplayName string  `json:"display_name"`
	Handle      *string `json:"handle,omitempty"`
	PhoneMasked string  `json:"phone_masked"`
}

type lockedWallet struct {
	WalletID           uuid.UUID
	UserID             uuid.UUID
	AccountID          uuid.UUID
	Currency           string
	Status             string
	FreezeMode         string
	LedgerBalanceMinor int64
	HeldMinor          int64
	AvailableMinor     int64
}

type resolvedRecipient struct {
	UserID      uuid.UUID
	DisplayName string
	Handle      *string
	PhoneE164   string
}

// MerchantPayment is a customer paying a shop (FR-MER-3). The payer is debited
// exactly AmountMinor; the merchant fee comes out of the shop's side.
type MerchantPayment struct {
	PayerUserID       uuid.UUID
	MerchantUserID    uuid.UUID
	AmountMinor       int64
	Currency          string
	Note              string
	IdempotencyKey    string
	DeviceFingerprint string
}

// feeSide says whose wallet the fee leaves.
type feeSide int

const (
	feeFromSender feeSide = iota
	feeFromRecipient
)

// movement is one wallet-to-wallet post. P2P and merchant payments share the
// locking, limits, reference, events, and outbox; they differ in kind and in
// who carries the fee.
type movement struct {
	kind              string
	senderUserID      uuid.UUID
	recipient         resolvedRecipient
	amountMinor       int64
	feeMinor          int64
	feeFrom           feeSide
	currency          string
	note              string
	idempotencyKey    string
	deviceFingerprint string
	// decision is scored and committed before the money transaction starts.
	// Nil means moveOnTx should score itself (money-request pay, which
	// already holds the caller's connection).
	decision *risk.Decision
}

// Preview returns amount, fee, total debit, and recipient display — and moves
// nothing (FR-TRF-2).
func (s *Service) Preview(ctx context.Context, in PreviewRequest) (PreviewResult, error) {
	if s.pool == nil {
		return PreviewResult{}, httpx.Internal("Transfer store is not configured.")
	}
	if err := validatePreview(in); err != nil {
		return PreviewResult{}, err
	}

	recipient, err := s.resolveRecipient(ctx, in.RecipientQuery)
	if err != nil {
		return PreviewResult{}, err
	}
	if recipient.UserID == in.SenderUserID {
		return PreviewResult{}, errSelfTransfer()
	}

	feeMinor, err := s.fees.ForAmount(ctx, in.SenderUserID, kindP2P, in.AmountMinor)
	if err != nil {
		return PreviewResult{}, err
	}

	masked, err := wallet.MaskPhone(recipient.PhoneE164)
	if err != nil {
		return PreviewResult{}, httpx.Internal("Could not mask phone.")
	}

	return PreviewResult{
		AmountMinor:     in.AmountMinor,
		FeeMinor:        feeMinor,
		TotalDebitMinor: in.AmountMinor + feeMinor,
		Currency:        in.Currency,
		Recipient: PreviewRecipient{
			DisplayName: recipient.DisplayName,
			Handle:      recipient.Handle,
			PhoneMasked: masked,
		},
	}, nil
}

// Transfer moves amount_minor from the sender's ETB wallet to the recipient.
//
// Recipient lookup, the fee quote, and the risk decision run on the pool
// *before* Begin. Risk commits its own short transaction. Doing that while
// the money transaction already holds a connection deadlocks the pool once
// every slot is taken: each caller waits for a second connection that will
// never arrive (DB_MAX_CONNS=10, a 16-way storm, context deadline on
// "risk: insert decision").
// Inside the transaction:
//  1. Lock both wallets (and their accounts) in sorted wallet-id order.
//  2. Check freeze, self-send, available balance, and KYC tier limits.
//  3. Insert transactions as pending, post the p2p journal, mark completed.
//
// The fee is computed from fee_rules. expected_fee_minor must match or the
// call returns 409 fee_changed and moves nothing (FR-TRF-3, PRD §7.3).
// limit.Check / CheckReceive run after locks and before the journal so races
// cannot slip past a daily or max-balance cap (PRD §12.1).
func (s *Service) Transfer(ctx context.Context, in Request) (Result, error) {
	if s.pool == nil {
		return Result{}, httpx.Internal("Transfer store is not configured.")
	}
	if err := validateRequest(in); err != nil {
		return Result{}, err
	}

	recipient, err := s.resolveRecipientFor(ctx, transferdb.New(s.pool), in)
	if err != nil {
		return Result{}, err
	}
	if recipient.UserID == in.SenderUserID {
		return Result{}, errSelfTransfer()
	}

	feeMinor, err := s.fees.ForAmount(ctx, in.SenderUserID, kindP2P, in.AmountMinor)
	if err != nil {
		return Result{}, err
	}
	if in.ExpectedFeeMinor != feeMinor {
		return Result{}, errFeeChanged(in.ExpectedFeeMinor, feeMinor)
	}

	scored, err := s.scoreRisk(ctx, in.SenderUserID, recipient, in.AmountMinor, in.Currency, in.DeviceFingerprint)
	if err != nil {
		return Result{}, err
	}
	if scored != nil && scored.Outcome == risk.Block {
		metrics.RecordMoneyMovement(kindP2P, "blocked")
		return Result{}, risk.ErrBlocked()
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Result{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	mv := p2pMovement(in, recipient, feeMinor)
	mv.decision = scored
	out, err := s.moveOnTx(ctx, tx, mv)
	if err != nil {
		return Result{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Result{}, err
	}
	return out, nil
}

// MerchantPay posts a merchant_payment from a customer to a shop's wallet.
//
// The merchant fee is priced from fee_rules with the *merchant's* tier and is
// debited from the merchant inside the same journal, so the payer's total is
// the amount on the QR and nothing more (FR-MER-3, PRD §7.3). The payer still
// passes the usual outgoing tier caps; the shop still passes max-balance.
func (s *Service) MerchantPay(ctx context.Context, in MerchantPayment) (Result, error) {
	if s.pool == nil {
		return Result{}, httpx.Internal("Transfer store is not configured.")
	}
	if err := validateMerchantPayment(in); err != nil {
		return Result{}, err
	}
	if in.MerchantUserID == in.PayerUserID {
		return Result{}, errSelfTransfer()
	}

	recipient, err := lookupRecipientByID(ctx, transferdb.New(s.pool), in.MerchantUserID)
	if err != nil {
		return Result{}, err
	}
	feeMinor, err := s.fees.ForAmount(ctx, in.MerchantUserID, kindMerchantPayment, in.AmountMinor)
	if err != nil {
		return Result{}, err
	}
	if feeMinor >= in.AmountMinor {
		return Result{}, httpx.ValidationFailed("Amount is too small to cover the merchant fee.")
	}

	scored, err := s.scoreRisk(ctx, in.PayerUserID, recipient, in.AmountMinor, in.Currency, in.DeviceFingerprint)
	if err != nil {
		return Result{}, err
	}
	if scored != nil && scored.Outcome == risk.Block {
		metrics.RecordMoneyMovement(kindMerchantPayment, "blocked")
		return Result{}, risk.ErrBlocked()
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Result{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	out, err := s.moveOnTx(ctx, tx, movement{
		kind:              kindMerchantPayment,
		senderUserID:      in.PayerUserID,
		recipient:         recipient,
		amountMinor:       in.AmountMinor,
		feeMinor:          feeMinor,
		feeFrom:           feeFromRecipient,
		currency:          in.Currency,
		note:              in.Note,
		idempotencyKey:    in.IdempotencyKey,
		deviceFingerprint: in.DeviceFingerprint,
		decision:          scored,
	})
	if err != nil {
		return Result{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Result{}, err
	}
	return out, nil
}

// scoreRisk commits the decision on its own connection, then returns.
// The caller must not be holding a pool connection. A nil decision means
// risk is not wired.
func (s *Service) scoreRisk(
	ctx context.Context,
	sender uuid.UUID,
	recipient resolvedRecipient,
	amount int64,
	currency, device string,
) (*risk.Decision, error) {
	if s.risk == nil {
		return nil, nil
	}
	frozen := false
	w, err := transferdb.New(s.pool).GetWalletByUserCurrency(ctx, transferdb.GetWalletByUserCurrencyParams{
		UserID:   recipient.UserID,
		Currency: currency,
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		return nil, err
	default:
		frozen = w.Status == "frozen" || w.FreezeMode == "full"
	}
	d, err := s.risk.Evaluate(ctx, nil, risk.Input{
		UserID:                sender,
		RecipientUserID:       recipient.UserID,
		AmountMinor:           amount,
		Currency:              currency,
		DeviceFingerprint:     device,
		RecipientWalletFrozen: frozen,
	})
	if err != nil {
		return nil, err
	}
	return &d, nil
}

func p2pMovement(in Request, recipient resolvedRecipient, feeMinor int64) movement {
	return movement{
		kind:              kindP2P,
		senderUserID:      in.SenderUserID,
		recipient:         recipient,
		amountMinor:       in.AmountMinor,
		feeMinor:          feeMinor,
		feeFrom:           feeFromSender,
		currency:          in.Currency,
		note:              in.Note,
		idempotencyKey:    in.IdempotencyKey,
		deviceFingerprint: in.DeviceFingerprint,
	}
}

// TransferInTx is Transfer on a caller-owned transaction. Money requests use it
// so the pay claim and the p2p post commit together — two concurrent pays cannot
// both move money (FR-REQ-4). Lookups stay on tx so Pay does not borrow a second
// pool connection while the request row is locked.
func (s *Service) TransferInTx(ctx context.Context, tx pgx.Tx, in Request) (Result, error) {
	if tx == nil {
		return Result{}, httpx.Internal("Transfer transaction is required.")
	}
	if err := validateRequest(in); err != nil {
		return Result{}, err
	}

	q := transferdb.New(tx)
	recipient, err := s.resolveRecipientFor(ctx, q, in)
	if err != nil {
		return Result{}, err
	}
	if recipient.UserID == in.SenderUserID {
		return Result{}, errSelfTransfer()
	}

	feeMinor, err := s.fees.ForAmountOn(ctx, tx, in.SenderUserID, kindP2P, in.AmountMinor)
	if err != nil {
		return Result{}, err
	}
	if in.ExpectedFeeMinor != feeMinor {
		return Result{}, errFeeChanged(in.ExpectedFeeMinor, feeMinor)
	}

	return s.moveOnTx(ctx, tx, p2pMovement(in, recipient, feeMinor))
}

func (s *Service) moveOnTx(ctx context.Context, tx pgx.Tx, mv movement) (Result, error) {
	q := transferdb.New(tx)
	recipient := mv.recipient

	fromWallet, err := q.GetWalletByUserCurrency(ctx, transferdb.GetWalletByUserCurrencyParams{
		UserID:   mv.senderUserID,
		Currency: mv.currency,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Result{}, httpx.ValidationFailed("Sender has no ETB wallet.")
		}
		return Result{}, err
	}
	toWallet, err := q.GetWalletByUserCurrency(ctx, transferdb.GetWalletByUserCurrencyParams{
		UserID:   recipient.UserID,
		Currency: mv.currency,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Result{}, errRecipientNotFound()
		}
		return Result{}, err
	}

	locked, err := lockWalletsOrdered(ctx, q, fromWallet.ID, toWallet.ID)
	if err != nil {
		return Result{}, err
	}
	from := locked[fromWallet.ID]
	to := locked[toWallet.ID]

	if err := checkSender(from); err != nil {
		return Result{}, err
	}
	// When risk is wired it owns the frozen-counterpart block so a decision
	// row survives. Without risk, keep the hard recipient freeze check.
	if err := checkRecipient(to, s.risk != nil); err != nil {
		return Result{}, err
	}

	debitTotal, creditNet := mv.amountMinor+mv.feeMinor, mv.amountMinor
	if mv.feeFrom == feeFromRecipient {
		debitTotal, creditNet = mv.amountMinor, mv.amountMinor-mv.feeMinor
	}
	if from.AvailableMinor < debitTotal {
		return Result{}, errInsufficientFunds(from.AvailableMinor, debitTotal, mv.currency)
	}

	if err := limit.Check(ctx, tx, mv.senderUserID, mv.kind, mv.amountMinor); err != nil {
		return Result{}, err
	}
	if err := limit.CheckReceive(ctx, tx, to.UserID, to.LedgerBalanceMinor, creditNet); err != nil {
		return Result{}, err
	}

	var decision risk.Decision
	if mv.decision != nil {
		decision = *mv.decision
		// A freeze that landed after scoring must not post. The allow row
		// is already committed; the money transaction rolls back.
		if decision.Outcome == risk.Block || to.Status == "frozen" || to.FreezeMode == "full" {
			metrics.RecordMoneyMovement(mv.kind, "blocked")
			return Result{}, risk.ErrBlocked()
		}
	} else if s.risk != nil {
		// Money-request pay already holds the caller's connection. Evaluate
		// commits on a second one so a block survives that caller's rollback.
		// POST /v1/transfers does not use this branch.
		var err error
		decision, err = s.risk.Evaluate(ctx, tx, risk.Input{
			UserID:                mv.senderUserID,
			RecipientUserID:       recipient.UserID,
			AmountMinor:           mv.amountMinor,
			Currency:              mv.currency,
			DeviceFingerprint:     mv.deviceFingerprint,
			RecipientWalletFrozen: to.Status == "frozen" || to.FreezeMode == "full",
		})
		if err != nil {
			return Result{}, err
		}
		if decision.Outcome == risk.Block {
			metrics.RecordMoneyMovement(mv.kind, "blocked")
			return Result{}, risk.ErrBlocked()
		}
	}

	txID, err := uuid.NewV7()
	if err != nil {
		return Result{}, fmt.Errorf("transfer: transaction id: %w", err)
	}
	ref, err := allocateReference(ctx, q)
	if err != nil {
		return Result{}, err
	}

	var note *string
	if mv.note != "" {
		n := mv.note
		note = &n
	}
	var idem *string
	if mv.idempotencyKey != "" {
		k := mv.idempotencyKey
		idem = &k
	}
	senderID := mv.senderUserID
	fromID := from.WalletID
	toID := to.WalletID

	if _, err := q.InsertTransaction(ctx, transferdb.InsertTransactionParams{
		ID:              txID,
		Reference:       ref,
		Kind:            mv.kind,
		Status:          statusPending,
		InitiatorUserID: &senderID,
		FromWalletID:    &fromID,
		ToWalletID:      &toID,
		AmountMinor:     mv.amountMinor,
		FeeMinor:        mv.feeMinor,
		Currency:        mv.currency,
		Note:            note,
		IdempotencyKey:  idem,
	}); err != nil {
		return Result{}, mapInsertError(err)
	}

	if s.risk != nil && decision.ID != uuid.Nil {
		if err := s.risk.AttachTransaction(ctx, tx, decision.ID, txID); err != nil {
			return Result{}, err
		}
	}

	// Hold: reserve funds, leave the books alone, wait for Day 44 review.
	if s.risk != nil && decision.Outcome == risk.Hold {
		if err := s.risk.PlaceHold(ctx, tx, fromID, txID, debitTotal, mv.currency); err != nil {
			return Result{}, err
		}
		held, err := markNeedsReview(ctx, q, txID)
		if err != nil {
			return Result{}, err
		}
		metrics.RecordMoneyMovement(mv.kind, "held")
		return Result{Transaction: transactionFrom(held)}, nil
	}

	feeAccountID, err := feeRevenueAccountID(ctx, tx)
	if err != nil {
		return Result{}, err
	}
	var journal ledger.Journal
	description := "P2P " + ref
	if mv.feeFrom == feeFromRecipient {
		journal, err = buildMerchantJournal(from.AccountID, to.AccountID, feeAccountID, mv.amountMinor, mv.feeMinor, mv.currency)
		description = "Merchant " + ref
	} else {
		journal, err = buildP2PJournal(from.AccountID, to.AccountID, feeAccountID, mv.amountMinor, mv.feeMinor, mv.currency)
	}
	if err != nil {
		return Result{}, err
	}
	journal = journal.WithTransactionID(txID).WithDescription(description)
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		if errors.Is(err, ledger.ErrNegativeBalance) {
			return Result{}, errInsufficientFunds(from.AvailableMinor, debitTotal, mv.currency)
		}
		return Result{}, err
	}

	eventID, err := uuid.NewV7()
	if err != nil {
		return Result{}, fmt.Errorf("transfer: event id: %w", err)
	}
	reason := "transfer completed"
	if _, err := q.InsertTransactionEvent(ctx, transferdb.InsertTransactionEventParams{
		ID:            eventID,
		TransactionID: txID,
		FromStatus:    statusPending,
		ToStatus:      statusCompleted,
		Reason:        &reason,
		Actor:         actorUser,
	}); err != nil {
		return Result{}, fmt.Errorf("transfer: event: %w", err)
	}

	completed, err := q.CompleteTransaction(ctx, txID)
	if err != nil {
		return Result{}, fmt.Errorf("transfer: complete: %w", err)
	}
	if completed.Status != statusCompleted {
		return Result{}, httpx.Internal("Transfer did not complete.")
	}

	if s.outbox != nil {
		if _, err := s.outbox.Write(ctx, tx, outbox.TopicTransferCompleted, map[string]any{
			"transaction_id": completed.ID,
			"reference":      completed.Reference,
			"amount_minor":   completed.AmountMinor,
			"fee_minor":      completed.FeeMinor,
			"currency":       completed.Currency,
			"from_wallet_id": fromID,
			"to_wallet_id":   toID,
		}); err != nil {
			return Result{}, err
		}
	}

	metrics.RecordMoneyMovement(mv.kind, "completed")
	return Result{Transaction: transactionFrom(completed)}, nil
}

func markNeedsReview(ctx context.Context, q *transferdb.Queries, txID uuid.UUID) (transferdb.Transaction, error) {
	eventID, err := uuid.NewV7()
	if err != nil {
		return transferdb.Transaction{}, fmt.Errorf("transfer: review event id: %w", err)
	}
	reason := "held for risk review"
	if _, err := q.InsertTransactionEvent(ctx, transferdb.InsertTransactionEventParams{
		ID: eventID, TransactionID: txID,
		FromStatus: statusPending, ToStatus: statusNeedsReview,
		Reason: &reason, Actor: actorSystem,
	}); err != nil {
		return transferdb.Transaction{}, fmt.Errorf("transfer: review event: %w", err)
	}
	row, err := q.MarkTransactionNeedsReview(ctx, txID)
	if err != nil {
		return transferdb.Transaction{}, fmt.Errorf("transfer: needs_review: %w", err)
	}
	return row, nil
}

func validatePreview(in PreviewRequest) error {
	if in.SenderUserID == uuid.Nil {
		return httpx.ValidationFailed("User id is required.")
	}
	if strings.TrimSpace(in.RecipientQuery) == "" {
		return httpx.ValidationFailed("Recipient is required.")
	}
	if in.Currency != wallet.CurrencyETB && in.Currency != ledger.CurrencyETB {
		return httpx.ValidationFailed("Currency must be ETB.")
	}
	if in.AmountMinor <= 0 || in.AmountMinor > ledger.MaxAmountMinor {
		return httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}
	return nil
}

func validateRequest(in Request) error {
	if in.SenderUserID == uuid.Nil {
		return httpx.ValidationFailed("User id is required.")
	}
	if in.RecipientUserID == uuid.Nil && strings.TrimSpace(in.RecipientQuery) == "" {
		return httpx.ValidationFailed("Recipient is required.")
	}
	if in.Currency != wallet.CurrencyETB && in.Currency != ledger.CurrencyETB {
		return httpx.ValidationFailed("Currency must be ETB.")
	}
	if in.AmountMinor <= 0 || in.AmountMinor > ledger.MaxAmountMinor {
		return httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}
	if in.ExpectedFeeMinor < 0 || in.ExpectedFeeMinor > ledger.MaxAmountMinor {
		return httpx.ValidationFailed("expected_fee_minor must be zero or a positive amount within limits.")
	}
	if utf8.RuneCountInString(in.Note) > maxNoteRunes {
		return httpx.ValidationFailed("Note must be at most 140 characters.")
	}
	return nil
}

func validateMerchantPayment(in MerchantPayment) error {
	if in.PayerUserID == uuid.Nil || in.MerchantUserID == uuid.Nil {
		return httpx.ValidationFailed("User id is required.")
	}
	if in.Currency != ledger.CurrencyETB {
		return httpx.ValidationFailed("Currency must be ETB.")
	}
	if in.AmountMinor <= 0 || in.AmountMinor > ledger.MaxAmountMinor {
		return httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}
	if utf8.RuneCountInString(in.Note) > maxNoteRunes {
		return httpx.ValidationFailed("Note must be at most 140 characters.")
	}
	return nil
}

func (s *Service) resolveRecipientFor(ctx context.Context, q *transferdb.Queries, in Request) (resolvedRecipient, error) {
	if in.RecipientUserID != uuid.Nil {
		return lookupRecipientByID(ctx, q, in.RecipientUserID)
	}
	return s.resolveRecipientOn(ctx, q, in.RecipientQuery)
}

func (s *Service) resolveRecipient(ctx context.Context, raw string) (resolvedRecipient, error) {
	return s.resolveRecipientOn(ctx, transferdb.New(s.pool), raw)
}

func (s *Service) resolveRecipientOn(ctx context.Context, q *transferdb.Queries, raw string) (resolvedRecipient, error) {
	query, err := wallet.ParseLookup(raw)
	if err != nil {
		return resolvedRecipient{}, err
	}
	switch query.Kind {
	case wallet.QueryPhone:
		row, err := q.LookupRecipientByPhone(ctx, query.Value)
		if err != nil {
			return resolvedRecipient{}, lookupError(err)
		}
		return resolvedRecipient{
			UserID:      row.ID,
			DisplayName: row.DisplayName,
			Handle:      row.Handle,
			PhoneE164:   row.PhoneE164,
		}, nil
	case wallet.QueryHandle:
		handle := query.Value
		row, err := q.LookupRecipientByHandle(ctx, &handle)
		if err != nil {
			return resolvedRecipient{}, lookupError(err)
		}
		return resolvedRecipient{
			UserID:      row.ID,
			DisplayName: row.DisplayName,
			Handle:      row.Handle,
			PhoneE164:   row.PhoneE164,
		}, nil
	default:
		return resolvedRecipient{}, httpx.ValidationFailed("Enter a phone number or @handle.")
	}
}

func lookupRecipientByID(ctx context.Context, q *transferdb.Queries, userID uuid.UUID) (resolvedRecipient, error) {
	row, err := q.LookupRecipientByID(ctx, userID)
	if err != nil {
		return resolvedRecipient{}, lookupError(err)
	}
	return resolvedRecipient{
		UserID:      row.ID,
		DisplayName: row.DisplayName,
		Handle:      row.Handle,
		PhoneE164:   row.PhoneE164,
	}, nil
}

func lookupError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return errRecipientNotFound()
	}
	return err
}

func lockWalletsOrdered(ctx context.Context, q *transferdb.Queries, a, b uuid.UUID) (map[uuid.UUID]lockedWallet, error) {
	ids := []uuid.UUID{a, b}
	slices.SortFunc(ids, func(x, y uuid.UUID) int {
		return bytes.Compare(x[:], y[:])
	})
	out := make(map[uuid.UUID]lockedWallet, 2)
	for _, id := range ids {
		row, err := q.LockWalletBalance(ctx, id)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, errRecipientNotFound()
			}
			return nil, fmt.Errorf("transfer: lock wallet: %w", err)
		}
		out[id] = lockedWallet{
			WalletID:           row.WalletID,
			UserID:             row.UserID,
			AccountID:          row.AccountID,
			Currency:           row.Currency,
			Status:             row.Status,
			FreezeMode:         row.FreezeMode,
			LedgerBalanceMinor: row.LedgerBalanceMinor,
			HeldMinor:          row.HeldMinor,
			AvailableMinor:     row.LedgerBalanceMinor - row.HeldMinor,
		}
	}
	return out, nil
}

func checkSender(w lockedWallet) error {
	if w.Status == "closed" {
		return errWalletFrozen("Your wallet is closed and cannot send money.")
	}
	if w.Status == "frozen" || w.FreezeMode == "debit" || w.FreezeMode == "full" {
		return errWalletFrozen("Your wallet is frozen and cannot send money.")
	}
	if w.Status != "active" || w.FreezeMode != "none" {
		return errWalletFrozen("Your wallet cannot send money right now.")
	}
	return nil
}

func checkRecipient(w lockedWallet, riskOwnsFreeze bool) error {
	if w.Status == "closed" {
		return errRecipientNotFound()
	}
	if !riskOwnsFreeze && w.FreezeMode == "full" {
		return errWalletFrozen("The recipient wallet is frozen and cannot receive money.")
	}
	return nil
}

// buildP2PJournal matches PRD §7.3:
//
//	fee 0: Debit sender amount / Credit recipient amount
//	fee n: Debit sender amount+n / Credit recipient amount / Credit fee_revenue n
//
// The fee_revenue line is a posting, not a locked row (ADR 0003, PRD §8.2).
func buildP2PJournal(fromAccount, toAccount, feeAccount uuid.UUID, amount, feeMinor int64, currency string) (ledger.Journal, error) {
	if feeMinor < 0 {
		return ledger.Journal{}, httpx.Internal("Fee cannot be negative.")
	}
	if feeMinor == 0 {
		money, err := ledger.NewMoney(amount, currency)
		if err != nil {
			return ledger.Journal{}, httpx.ValidationFailed("Amount must be a positive amount within limits.")
		}
		debit, err := ledger.NewLine(fromAccount, ledger.Debit, money)
		if err != nil {
			return ledger.Journal{}, err
		}
		credit, err := ledger.NewLine(toAccount, ledger.Credit, money)
		if err != nil {
			return ledger.Journal{}, err
		}
		return ledger.NewJournal(ledger.KindP2P, []ledger.Line{debit, credit})
	}

	debitTotal, ok := addMinor(amount, feeMinor)
	if !ok {
		return ledger.Journal{}, httpx.ValidationFailed("Amount plus fee is out of range.")
	}
	debitMoney, err := ledger.NewMoney(debitTotal, currency)
	if err != nil {
		return ledger.Journal{}, httpx.ValidationFailed("Amount plus fee must be a positive amount within limits.")
	}
	recvMoney, err := ledger.NewMoney(amount, currency)
	if err != nil {
		return ledger.Journal{}, httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}
	feeMoney, err := ledger.NewMoney(feeMinor, currency)
	if err != nil {
		return ledger.Journal{}, httpx.ValidationFailed("Fee must be a positive amount within limits.")
	}
	if feeAccount == uuid.Nil {
		return ledger.Journal{}, httpx.Internal("Fee revenue account is not configured.")
	}

	debit, err := ledger.NewLine(fromAccount, ledger.Debit, debitMoney)
	if err != nil {
		return ledger.Journal{}, err
	}
	creditRecv, err := ledger.NewLine(toAccount, ledger.Credit, recvMoney)
	if err != nil {
		return ledger.Journal{}, err
	}
	creditFee, err := ledger.NewLine(feeAccount, ledger.Credit, feeMoney)
	if err != nil {
		return ledger.Journal{}, err
	}
	return ledger.NewJournal(ledger.KindP2P, []ledger.Line{debit, creditRecv, creditFee})
}

// buildMerchantJournal matches PRD §7.3 "Merchant pay 300, merchant fee 3":
//
//	Debit payer 300 / Credit merchant 300
//	Debit merchant 3 / Credit fee_revenue 3
//
// The sale is credited before the fee is debited, so the merchant's last
// posting carries the balance the receipt shows.
func buildMerchantJournal(payerAccount, merchantAccount, feeAccount uuid.UUID, amount, feeMinor int64, currency string) (ledger.Journal, error) {
	if feeMinor < 0 || feeMinor >= amount {
		return ledger.Journal{}, httpx.Internal("Merchant fee must be below the amount.")
	}
	sale, err := ledger.NewMoney(amount, currency)
	if err != nil {
		return ledger.Journal{}, httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}
	debitPayer, err := ledger.NewLine(payerAccount, ledger.Debit, sale)
	if err != nil {
		return ledger.Journal{}, err
	}
	creditMerchant, err := ledger.NewLine(merchantAccount, ledger.Credit, sale)
	if err != nil {
		return ledger.Journal{}, err
	}
	lines := []ledger.Line{debitPayer, creditMerchant}
	if feeMinor > 0 {
		if feeAccount == uuid.Nil {
			return ledger.Journal{}, httpx.Internal("Fee revenue account is not configured.")
		}
		feeMoney, err := ledger.NewMoney(feeMinor, currency)
		if err != nil {
			return ledger.Journal{}, httpx.ValidationFailed("Fee must be a positive amount within limits.")
		}
		debitMerchant, err := ledger.NewLine(merchantAccount, ledger.Debit, feeMoney)
		if err != nil {
			return ledger.Journal{}, err
		}
		creditFee, err := ledger.NewLine(feeAccount, ledger.Credit, feeMoney)
		if err != nil {
			return ledger.Journal{}, err
		}
		lines = append(lines, debitMerchant, creditFee)
	}
	return ledger.NewJournal(ledger.KindMerchantPayment, lines)
}

func feeRevenueAccountID(ctx context.Context, tx pgx.Tx) (uuid.UUID, error) {
	acct, err := ledgerdb.New(tx).GetAccountByCode(ctx, ledger.CodeFeeRevenue)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, httpx.Internal("Fee revenue account is not configured.")
		}
		return uuid.Nil, err
	}
	return acct.ID, nil
}

func addMinor(a, b int64) (int64, bool) {
	sum := a + b
	if (b > 0 && sum < a) || (b < 0 && sum > a) {
		return 0, false
	}
	return sum, true
}

func allocateReference(ctx context.Context, q *transferdb.Queries) (string, error) {
	for i := 0; i < maxReferenceTries; i++ {
		ref, err := NewReference()
		if err != nil {
			return "", err
		}
		exists, err := q.ReferenceExists(ctx, ref)
		if err != nil {
			return "", fmt.Errorf("transfer: reference check: %w", err)
		}
		if !exists {
			return ref, nil
		}
	}
	return "", httpx.Internal("Could not allocate a transfer reference.")
}

func transactionFrom(row transferdb.Transaction) Transaction {
	out := Transaction{
		ID:             row.ID,
		Reference:      row.Reference,
		Kind:           row.Kind,
		Status:         row.Status,
		AmountMinor:    row.AmountMinor,
		FeeMinor:       row.FeeMinor,
		Currency:       row.Currency,
		Note:           row.Note,
		CreatedAt:      row.CreatedAt,
		CompletedAt:    row.CompletedAt,
		IdempotencyKey: row.IdempotencyKey,
	}
	if row.FromWalletID != nil {
		out.FromWalletID = *row.FromWalletID
	}
	if row.ToWalletID != nil {
		out.ToWalletID = *row.ToWalletID
	}
	return out
}

func mapInsertError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		if pgErr.ConstraintName == "transactions_user_idempotency_key_idx" {
			return httpx.Conflict("A transfer with this Idempotency-Key already exists.")
		}
		if pgErr.ConstraintName == "transactions_reference_unique" {
			return httpx.Internal("Transfer reference collision.")
		}
	}
	return fmt.Errorf("transfer: insert: %w", err)
}
