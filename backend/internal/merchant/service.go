package merchant

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/merchant/merchantdb"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
)

const (
	merchantTier    = 2
	statusActive    = "active"
	userActive      = "active"
	maxCodeTries    = 8
	minNameRunes    = 2
	maxNameRunes    = 60
	maxNoteRunes    = 140
	defaultCategory = "other"
)

var categories = map[string]struct{}{
	"food_drink": {}, "grocery": {}, "retail": {}, "services": {}, "transport": {}, "other": {},
}

// Service owns merchant profiles, QR signing, and QR payments (FR-MER).
type Service struct {
	pool      *pgxpool.Pool
	q         *merchantdb.Queries
	transfers *transfer.Service
}

// NewService builds a merchant service. transfers posts the payment.
func NewService(pool *pgxpool.Pool, transfers *transfer.Service) *Service {
	return &Service{pool: pool, q: merchantdb.New(pool), transfers: transfers}
}

// Profile is the merchant's own view of their shop.
type Profile struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"display_name"`
	Category    string    `json:"category"`
	Code        string    `json:"code"`
	Status      string    `json:"status"`
	CreatedAt   time.Time `json:"created_at"`
}

// Card is what a paying customer sees: enough to know who they pay.
type Card struct {
	DisplayName string `json:"display_name"`
	Category    string `json:"category"`
	Code        string `json:"code"`
}

// QR is GET /v1/merchants/me/qr.
type QR struct {
	Merchant    Profile `json:"merchant"`
	Payload     string  `json:"payload"`
	AmountMinor *int64  `json:"amount_minor,omitempty"`
	Currency    string  `json:"currency"`
}

// CreateInput is POST /v1/merchants.
type CreateInput struct {
	UserID      uuid.UUID
	DisplayName string
	Category    string
}

// Target is a scanned payload or a typed code. Exactly one is set.
type Target struct {
	Payload string
	Code    string
}

// PreviewInput is POST /v1/merchant-payments/preview.
type PreviewInput struct {
	PayerUserID uuid.UUID
	Target      Target
	AmountMinor int64
}

// Preview is the confirm screen. The payer's fee is always zero.
type Preview struct {
	Merchant        Card   `json:"merchant"`
	AmountFixed     bool   `json:"amount_fixed"`
	AmountMinor     int64  `json:"amount_minor"`
	FeeMinor        int64  `json:"fee_minor"`
	TotalDebitMinor int64  `json:"total_debit_minor"`
	Currency        string `json:"currency"`
}

// PayInput is POST /v1/merchant-payments.
type PayInput struct {
	PayerUserID    uuid.UUID
	Target         Target
	AmountMinor    int64
	Note           string
	IdempotencyKey string
}

// PayResult is the shop that was paid plus the recorded transaction.
type PayResult struct {
	Merchant    Card                 `json:"merchant"`
	Transaction transfer.Transaction `json:"transaction"`
}

type resolved struct {
	row         merchantdb.Merchant
	fixedAmount int64
}

// Create opens a merchant profile for a tier-2 user (FR-MER-1).
func (s *Service) Create(ctx context.Context, in CreateInput) (Profile, error) {
	if s.pool == nil {
		return Profile{}, httpx.Internal("Merchant store is not configured.")
	}
	if in.UserID == uuid.Nil {
		return Profile{}, httpx.ValidationFailed("User id is required.")
	}
	name := strings.Join(strings.Fields(in.DisplayName), " ")
	if n := utf8.RuneCountInString(name); n < minNameRunes || n > maxNameRunes {
		return Profile{}, httpx.ValidationFailed("Shop name must be 2 to 60 characters.")
	}
	category := strings.TrimSpace(strings.ToLower(in.Category))
	if category == "" {
		category = defaultCategory
	}
	if _, ok := categories[category]; !ok {
		return Profile{}, httpx.ValidationFailed("Category must be one of food_drink, grocery, retail, services, transport, other.")
	}

	owner, err := s.q.GetOwnerTier(ctx, in.UserID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Profile{}, httpx.ValidationFailed("User not found.")
		}
		return Profile{}, err
	}
	if owner.Status != userActive || owner.KycTier < merchantTier {
		return Profile{}, errTierRequired()
	}

	secret, err := NewSecret()
	if err != nil {
		return Profile{}, err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return Profile{}, fmt.Errorf("merchant: id: %w", err)
	}
	for i := 0; i < maxCodeTries; i++ {
		code, err := NewCode()
		if err != nil {
			return Profile{}, err
		}
		row, err := s.q.InsertMerchant(ctx, merchantdb.InsertMerchantParams{
			ID:          id,
			UserID:      in.UserID,
			DisplayName: name,
			Category:    category,
			Code:        code,
			QrSecret:    secret,
		})
		if err == nil {
			return profileFrom(row), nil
		}
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			switch pgErr.ConstraintName {
			case "merchants_user_unique":
				return Profile{}, errMerchantExists()
			case "merchants_code_unique":
				continue
			}
		}
		return Profile{}, fmt.Errorf("merchant: insert: %w", err)
	}
	return Profile{}, httpx.Internal("Could not allocate a merchant code.")
}

// QRFor signs the caller's QR. amountMinor 0 is the static shop code; a
// positive amount is a one-sale code the customer cannot change.
func (s *Service) QRFor(ctx context.Context, userID uuid.UUID, amountMinor int64) (QR, error) {
	if s.pool == nil {
		return QR{}, httpx.Internal("Merchant store is not configured.")
	}
	if amountMinor < 0 || amountMinor > ledger.MaxAmountMinor {
		return QR{}, httpx.ValidationFailed("amount_minor must be a positive amount within limits.")
	}
	row, err := s.q.GetMerchantByUserID(ctx, userID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return QR{}, errMerchantNotFound("You do not have a merchant profile yet.")
		}
		return QR{}, err
	}
	payload, err := Sign(row.QrSecret, Payload{
		MerchantID:  row.ID,
		AmountMinor: amountMinor,
		Currency:    ledger.CurrencyETB,
	})
	if err != nil {
		return QR{}, err
	}
	out := QR{Merchant: profileFrom(row), Payload: payload, Currency: ledger.CurrencyETB}
	if amountMinor > 0 {
		a := amountMinor
		out.AmountMinor = &a
	}
	return out, nil
}

// Preview verifies the code and prices the payment. Nothing moves.
func (s *Service) Preview(ctx context.Context, in PreviewInput) (Preview, error) {
	if s.pool == nil {
		return Preview{}, httpx.Internal("Merchant store is not configured.")
	}
	target, err := s.resolve(ctx, in.Target)
	if err != nil {
		return Preview{}, err
	}
	if target.row.UserID == in.PayerUserID {
		return Preview{}, errSelfPay()
	}
	amount := in.AmountMinor
	if target.fixedAmount > 0 {
		if amount != 0 && amount != target.fixedAmount {
			return Preview{}, errQRAmountMismatch()
		}
		amount = target.fixedAmount
	} else if amount < 0 || amount > ledger.MaxAmountMinor {
		return Preview{}, httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}
	return Preview{
		Merchant:        cardFrom(target.row),
		AmountFixed:     target.fixedAmount > 0,
		AmountMinor:     amount,
		FeeMinor:        0,
		TotalDebitMinor: amount,
		Currency:        ledger.CurrencyETB,
	}, nil
}

// Pay moves the money once (FR-MER-3). The Idempotency-Key middleware and the
// transactions (initiator, idempotency_key) index make a second tap a replay.
func (s *Service) Pay(ctx context.Context, in PayInput) (PayResult, error) {
	if s.pool == nil || s.transfers == nil {
		return PayResult{}, httpx.Internal("Merchant store is not configured.")
	}
	if utf8.RuneCountInString(in.Note) > maxNoteRunes {
		return PayResult{}, httpx.ValidationFailed("Note must be at most 140 characters.")
	}
	target, err := s.resolve(ctx, in.Target)
	if err != nil {
		return PayResult{}, err
	}
	amount := in.AmountMinor
	if target.fixedAmount > 0 {
		if amount != 0 && amount != target.fixedAmount {
			return PayResult{}, errQRAmountMismatch()
		}
		amount = target.fixedAmount
	}
	if amount <= 0 || amount > ledger.MaxAmountMinor {
		return PayResult{}, httpx.ValidationFailed("Amount must be a positive amount within limits.")
	}

	xfer, err := s.transfers.MerchantPay(ctx, transfer.MerchantPayment{
		PayerUserID:    in.PayerUserID,
		MerchantUserID: target.row.UserID,
		AmountMinor:    amount,
		Currency:       ledger.CurrencyETB,
		Note:           strings.TrimSpace(in.Note),
		IdempotencyKey: in.IdempotencyKey,
	})
	if err != nil {
		var he *httpx.Error
		if errors.As(err, &he) && he.Code == transfer.CodeSelfTransfer {
			return PayResult{}, errSelfPay()
		}
		return PayResult{}, err
	}
	return PayResult{Merchant: cardFrom(target.row), Transaction: xfer.Transaction}, nil
}

// resolve turns a payload or code into a payable merchant. A payload is
// trusted only after its signature checks out against that merchant's secret;
// a missing merchant and a bad signature give the same answer.
func (s *Service) resolve(ctx context.Context, t Target) (resolved, error) {
	payload := strings.TrimSpace(t.Payload)
	code := strings.TrimSpace(t.Code)
	switch {
	case payload != "" && code != "":
		return resolved{}, httpx.ValidationFailed("Send either a QR payload or a merchant code, not both.")
	case payload != "":
		p, sig, err := Parse(payload)
		if err != nil {
			return resolved{}, errInvalidQR()
		}
		row, err := s.q.GetPayableMerchantByID(ctx, p.MerchantID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return resolved{}, errInvalidQR()
			}
			return resolved{}, err
		}
		if !Verify(row.QrSecret, p, sig) {
			return resolved{}, errInvalidQR()
		}
		if row.Status != statusActive {
			return resolved{}, errMerchantUnavailable()
		}
		return resolved{row: row, fixedAmount: p.AmountMinor}, nil
	case code != "":
		normalized, ok := NormalizeCode(code)
		if !ok {
			return resolved{}, httpx.ValidationFailed("A merchant code is 8 letters and digits, like 7K2M-9QXA.")
		}
		row, err := s.q.GetPayableMerchantByCode(ctx, normalized)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return resolved{}, errMerchantNotFound("No shop matches that code. Check it and try again.")
			}
			return resolved{}, err
		}
		if row.Status != statusActive {
			return resolved{}, errMerchantUnavailable()
		}
		return resolved{row: row}, nil
	default:
		return resolved{}, httpx.ValidationFailed("Scan a QR code or type the merchant code.")
	}
}

func profileFrom(row merchantdb.Merchant) Profile {
	return Profile{
		ID:          row.ID,
		DisplayName: row.DisplayName,
		Category:    row.Category,
		Code:        FormatCode(row.Code),
		Status:      row.Status,
		CreatedAt:   row.CreatedAt.UTC(),
	}
}

func cardFrom(row merchantdb.Merchant) Card {
	return Card{DisplayName: row.DisplayName, Category: row.Category, Code: FormatCode(row.Code)}
}
