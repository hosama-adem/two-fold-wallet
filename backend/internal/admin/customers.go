package admin

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

const (
	searchLimit    = 25
	minSearchRunes = 2
	maxSearchRunes = 64
	minPhoneDigits = 3
)

// CustomerSummary is one search result.
type CustomerSummary struct {
	ID          uuid.UUID `json:"id"`
	Phone       string    `json:"phone"`
	Handle      *string   `json:"handle"`
	DisplayName string    `json:"display_name"`
	KYCTier     int16     `json:"kyc_tier"`
	Status      string    `json:"status"`
	Frozen      bool      `json:"frozen"`
	CreatedAt   time.Time `json:"created_at"`
}

// CustomerProfile is the person, as support sees them.
type CustomerProfile struct {
	ID              uuid.UUID  `json:"id"`
	Phone           string     `json:"phone"`
	Handle          *string    `json:"handle"`
	DisplayName     string     `json:"display_name"`
	KYCTier         int16      `json:"kyc_tier"`
	Status          string     `json:"status"`
	PhoneVerifiedAt *time.Time `json:"phone_verified_at"`
	PINSet          bool       `json:"pin_set"`
	PINLockedUntil  *time.Time `json:"pin_locked_until"`
	CreatedAt       time.Time  `json:"created_at"`
}

// CustomerWallet is a wallet with its balance and freeze state.
type CustomerWallet struct {
	ID                 uuid.UUID `json:"id"`
	Currency           string    `json:"currency"`
	Status             string    `json:"status"`
	FreezeMode         string    `json:"freeze_mode"`
	FrozenReason       *string   `json:"frozen_reason"`
	LedgerBalanceMinor int64     `json:"ledger_balance_minor"`
	HeldMinor          int64     `json:"held_minor"`
	AvailableMinor     int64     `json:"available_minor"`
}

// CustomerKYC is one KYC application, without the identity data in it.
type CustomerKYC struct {
	ID           uuid.UUID  `json:"id"`
	TargetTier   int16      `json:"target_tier"`
	Status       string     `json:"status"`
	Reason       *string    `json:"reason"`
	ReviewedAt   *time.Time `json:"reviewed_at"`
	ReviewerName *string    `json:"reviewer_name"`
	CreatedAt    time.Time  `json:"created_at"`
}

// CustomerActivity is one transaction from the customer's side.
type CustomerActivity struct {
	ID          uuid.UUID `json:"id"`
	Reference   string    `json:"reference"`
	Kind        string    `json:"kind"`
	Status      string    `json:"status"`
	Direction   string    `json:"direction"`
	AmountMinor int64     `json:"amount_minor"`
	FeeMinor    int64     `json:"fee_minor"`
	Currency    string    `json:"currency"`
	CreatedAt   time.Time `json:"created_at"`
}

// CustomerDetail is everything on the customer page.
type CustomerDetail struct {
	Customer CustomerProfile    `json:"customer"`
	Wallets  []CustomerWallet   `json:"wallets"`
	KYC      []CustomerKYC      `json:"kyc"`
	Activity []CustomerActivity `json:"activity"`
}

// StaffActor names who took a staff action.
type StaffActor struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"display_name"`
	Role        Role      `json:"role"`
}

// StaffAction is one audit row about a customer, written by staff.
type StaffAction struct {
	ID         uuid.UUID       `json:"id"`
	Action     string          `json:"action"`
	TargetType *string         `json:"target_type"`
	TargetID   *uuid.UUID      `json:"target_id"`
	Summary    json.RawMessage `json:"summary"`
	Actor      *StaffActor     `json:"actor"`
	CreatedAt  time.Time       `json:"created_at"`
}

// searchQuery is a raw search box value turned into SQL arguments.
type searchQuery struct {
	term   string
	digits string
	id     *uuid.UUID
}

// parseSearch reads the search box. One string finds a person by name,
// @handle, phone (any part, local 09... or +251...), or customer id.
func parseSearch(raw string) (searchQuery, error) {
	q := strings.TrimSpace(raw)
	if q == "" {
		return searchQuery{}, nil
	}
	n := utf8.RuneCountInString(q)
	if n < minSearchRunes {
		return searchQuery{}, httpx.ValidationFailed("Type at least 2 characters to search.")
	}
	if n > maxSearchRunes {
		return searchQuery{}, httpx.ValidationFailed("Search is limited to 64 characters.")
	}
	out := searchQuery{term: escapeLike(strings.TrimPrefix(q, "@"))}
	if id, err := uuid.Parse(q); err == nil {
		out.id = &id
	}
	out.digits = phoneDigits(q)
	return out, nil
}

// phoneDigits returns the digits of something typed like a phone number,
// with a local leading 0 swapped for the 251 country code.
func phoneDigits(q string) string {
	var b strings.Builder
	for _, r := range q {
		switch {
		case unicode.IsDigit(r):
			b.WriteRune(r)
		case r == '+' || r == ' ' || r == '-' || r == '(' || r == ')':
		default:
			return ""
		}
	}
	d := b.String()
	if len(d) < minPhoneDigits {
		return ""
	}
	// Local Ethiopian mobiles are 09XXXXXXXX. A short digit run that
	// happens to start with 0 (last-six search "018815") is not a local
	// number — rewriting it to 251… would miss the E.164 suffix.
	if strings.HasPrefix(d, "09") {
		d = "251" + d[1:]
	}
	return d
}

func escapeLike(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

// SearchCustomers finds customers for support. An empty query lists the
// newest sign-ups.
func (s *Service) SearchCustomers(ctx context.Context, raw string) ([]CustomerSummary, error) {
	sq, err := parseSearch(raw)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.SearchCustomers(ctx, admindb.SearchCustomersParams{
		Term: sq.term, Digits: sq.digits, ID: sq.id, RowLimit: searchLimit,
	})
	if err != nil {
		return nil, err
	}
	out := make([]CustomerSummary, 0, len(rows))
	for _, r := range rows {
		out = append(out, CustomerSummary{
			ID: r.ID, Phone: r.PhoneE164, Handle: r.Handle, DisplayName: r.DisplayName,
			KYCTier: r.KycTier, Status: r.Status, Frozen: r.Frozen, CreatedAt: r.CreatedAt,
		})
	}
	return out, nil
}

// GetCustomer loads the customer page: profile, wallets, KYC, and the
// latest transactions.
func (s *Service) GetCustomer(ctx context.Context, id uuid.UUID) (CustomerDetail, error) {
	u, err := s.q.GetCustomer(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return CustomerDetail{}, customerNotFound()
		}
		return CustomerDetail{}, err
	}
	wallets, err := s.q.ListCustomerWallets(ctx, id)
	if err != nil {
		return CustomerDetail{}, err
	}
	kyc, err := s.q.ListCustomerKYC(ctx, id)
	if err != nil {
		return CustomerDetail{}, err
	}
	activity, err := s.q.ListCustomerActivity(ctx, id)
	if err != nil {
		return CustomerDetail{}, err
	}

	out := CustomerDetail{
		Customer: CustomerProfile{
			ID: u.ID, Phone: u.PhoneE164, Handle: u.Handle, DisplayName: u.DisplayName,
			KYCTier: u.KycTier, Status: u.Status, PhoneVerifiedAt: u.PhoneVerifiedAt,
			PINSet: u.PinSet, PINLockedUntil: u.PinLockedUntil, CreatedAt: u.CreatedAt,
		},
		Wallets:  make([]CustomerWallet, 0, len(wallets)),
		KYC:      make([]CustomerKYC, 0, len(kyc)),
		Activity: make([]CustomerActivity, 0, len(activity)),
	}
	for _, w := range wallets {
		out.Wallets = append(out.Wallets, CustomerWallet{
			ID: w.WalletID, Currency: w.Currency, Status: w.Status, FreezeMode: w.FreezeMode,
			FrozenReason: w.FrozenReason, LedgerBalanceMinor: w.LedgerBalanceMinor,
			HeldMinor: w.HeldMinor, AvailableMinor: w.AvailableMinor,
		})
	}
	for _, k := range kyc {
		out.KYC = append(out.KYC, CustomerKYC{
			ID: k.ID, TargetTier: k.TargetTier, Status: k.Status, Reason: k.Reason,
			ReviewedAt: k.ReviewedAt, ReviewerName: k.ReviewerName, CreatedAt: k.CreatedAt,
		})
	}
	for _, a := range activity {
		direction := "in"
		if a.Outgoing {
			direction = "out"
		}
		out.Activity = append(out.Activity, CustomerActivity{
			ID: a.ID, Reference: a.Reference, Kind: a.Kind, Status: a.Status, Direction: direction,
			AmountMinor: a.AmountMinor, FeeMinor: a.FeeMinor, Currency: a.Currency, CreatedAt: a.CreatedAt,
		})
	}
	return out, nil
}

// CustomerStaffActions lists what staff have done to this customer, newest
// first.
func (s *Service) CustomerStaffActions(ctx context.Context, id uuid.UUID) ([]StaffAction, error) {
	exists, err := s.q.CustomerExists(ctx, id)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, customerNotFound()
	}
	rows, err := s.q.ListCustomerStaffActions(ctx, id)
	if err != nil {
		return nil, err
	}
	out := make([]StaffAction, 0, len(rows))
	for _, r := range rows {
		a := StaffAction{
			ID: r.ID, Action: r.Action, TargetType: r.TargetType, TargetID: r.TargetID,
			Summary: r.Summary, CreatedAt: r.CreatedAt,
		}
		if r.ActorStaffID != nil && r.ActorName != nil && r.ActorRole != nil {
			a.Actor = &StaffActor{ID: *r.ActorStaffID, DisplayName: *r.ActorName, Role: Role(*r.ActorRole)}
		}
		out = append(out, a)
	}
	return out, nil
}

func customerNotFound() *httpx.Error {
	return httpx.NotFound("Customer not found.")
}
