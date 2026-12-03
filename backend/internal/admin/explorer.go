package admin

import (
	"context"
	"encoding/base64"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

const explorerPageSize = 50

var (
	transactionStatuses = []string{
		"pending", "processing", "needs_review", "completed", "failed", "reversed", "expired", "cancelled",
	}
	transactionKinds = []string{
		"p2p", "top_up", "cash_out", "merchant_payment", "money_request", "adjustment",
	}
)

// addis is the calendar the console's date filters use (PRD §12.1).
var addis = func() *time.Location {
	loc, err := time.LoadLocation("Africa/Addis_Ababa")
	if err != nil {
		return time.FixedZone("EAT", 3*60*60)
	}
	return loc
}()

// TransactionFilter is the explorer's query string.
type TransactionFilter struct {
	Q      string
	UserID string
	Status string
	Kind   string
	// From and To are Addis Ababa calendar days, both inclusive.
	From   string
	To     string
	Cursor string
}

// TxParty is the person behind one side of a transaction.
type TxParty struct {
	UserID      uuid.UUID `json:"user_id"`
	DisplayName string    `json:"display_name"`
	WalletID    uuid.UUID `json:"wallet_id"`
}

// TxSummary is one row in the explorer.
type TxSummary struct {
	ID          uuid.UUID  `json:"id"`
	Reference   string     `json:"reference"`
	Kind        string     `json:"kind"`
	Status      string     `json:"status"`
	AmountMinor int64      `json:"amount_minor"`
	FeeMinor    int64      `json:"fee_minor"`
	Currency    string     `json:"currency"`
	CreatedAt   time.Time  `json:"created_at"`
	CompletedAt *time.Time `json:"completed_at"`
	From        *TxParty   `json:"from"`
	To          *TxParty   `json:"to"`
}

// TxPage is one page of explorer results, newest first.
type TxPage struct {
	Items      []TxSummary `json:"items"`
	NextCursor *string     `json:"next_cursor"`
}

// TxPerson names the customer who started a transaction.
type TxPerson struct {
	UserID      uuid.UUID `json:"user_id"`
	DisplayName string    `json:"display_name"`
}

// TxRecord is the transaction row with everything a person needs to read it.
type TxRecord struct {
	TxSummary
	Note      *string   `json:"note"`
	Initiator *TxPerson `json:"initiator"`
}

// LedgerAccount is the account a journal line lands on.
type LedgerAccount struct {
	ID           uuid.UUID  `json:"id"`
	Code         string     `json:"code"`
	Type         string     `json:"type"`
	OwnerUserID  *uuid.UUID `json:"owner_user_id"`
	OwnerName    *string    `json:"owner_name"`
	MerchantName *string    `json:"merchant_name"`
}

// JournalLine is one posting, shown in the debit or the credit column.
// Exactly one of DebitMinor and CreditMinor is set.
type JournalLine struct {
	ID          uuid.UUID     `json:"id"`
	Account     LedgerAccount `json:"account"`
	DebitMinor  *int64        `json:"debit_minor"`
	CreditMinor *int64        `json:"credit_minor"`
	Currency    string        `json:"currency"`
	// BalanceAfterMinor is the customer wallet's balance after this line.
	// Platform accounts are posted without a row lock, so their running
	// balance is not shown.
	BalanceAfterMinor *int64 `json:"balance_after_minor"`
}

// JournalTotal is one currency's column sums. NetMinor is debits minus
// credits and is zero in a balanced journal.
type JournalTotal struct {
	Currency    string `json:"currency"`
	DebitMinor  int64  `json:"debit_minor"`
	CreditMinor int64  `json:"credit_minor"`
	NetMinor    int64  `json:"net_minor"`
}

// Journal is one business event on the books, with its lines and totals.
type Journal struct {
	ID                  uuid.UUID      `json:"id"`
	Kind                string         `json:"kind"`
	Description         *string        `json:"description"`
	ReversesJournalID   *uuid.UUID     `json:"reverses_journal_id"`
	ReversedByJournalID *uuid.UUID     `json:"reversed_by_journal_id"`
	CreatedAt           time.Time      `json:"created_at"`
	Lines               []JournalLine  `json:"lines"`
	Totals              []JournalTotal `json:"totals"`
	Balanced            bool           `json:"balanced"`
}

// ProviderPayment is the rail's side of a top-up or cash-out.
type ProviderPayment struct {
	ID          uuid.UUID `json:"id"`
	Provider    string    `json:"provider"`
	Direction   string    `json:"direction"`
	ProviderRef string    `json:"provider_ref"`
	Status      string    `json:"status"`
	AmountMinor int64     `json:"amount_minor"`
	Currency    string    `json:"currency"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

// TxDetail is the transaction page: what happened, both sides of the book,
// and what the provider says.
type TxDetail struct {
	Transaction     TxRecord         `json:"transaction"`
	Journals        []Journal        `json:"journals"`
	ProviderPayment *ProviderPayment `json:"provider_payment"`
}

// SearchTransactions is the explorer: newest first, filtered, one page at a
// time.
func (s *Service) SearchTransactions(ctx context.Context, f TransactionFilter) (TxPage, error) {
	params, err := s.transactionParams(f)
	if err != nil {
		return TxPage{}, err
	}
	rows, err := s.q.SearchTransactions(ctx, params)
	if err != nil {
		return TxPage{}, err
	}
	page := TxPage{Items: make([]TxSummary, 0, min(len(rows), explorerPageSize))}
	for i, r := range rows {
		if i == explorerPageSize {
			last := page.Items[len(page.Items)-1]
			next := encodeCursor(last.CreatedAt, last.ID)
			page.NextCursor = &next
			break
		}
		page.Items = append(page.Items, TxSummary{
			ID: r.ID, Reference: r.Reference, Kind: r.Kind, Status: r.Status,
			AmountMinor: r.AmountMinor, FeeMinor: r.FeeMinor, Currency: r.Currency,
			CreatedAt: r.CreatedAt, CompletedAt: r.CompletedAt,
			From: party(r.FromWalletID, r.FromUserID, r.FromName),
			To:   party(r.ToWalletID, r.ToUserID, r.ToName),
		})
	}
	return page, nil
}

func (s *Service) transactionParams(f TransactionFilter) (admindb.SearchTransactionsParams, error) {
	sq, err := parseSearch(f.Q)
	if err != nil {
		return admindb.SearchTransactionsParams{}, err
	}
	p := admindb.SearchTransactionsParams{
		Term:     sq.term,
		Digits:   sq.digits,
		TxnID:    sq.id,
		RowLimit: explorerPageSize + 1,
	}
	if v := strings.TrimSpace(f.UserID); v != "" {
		id, err := uuid.Parse(v)
		if err != nil {
			return p, httpx.ValidationFailed("user_id must be a customer ID.")
		}
		p.UserID = &id
	}
	if v := strings.TrimSpace(f.Status); v != "" {
		if !slices.Contains(transactionStatuses, v) {
			return p, httpx.ValidationFailed("Unknown status " + strconv.Quote(v) + ".")
		}
		p.Status = &v
	}
	if v := strings.TrimSpace(f.Kind); v != "" {
		if !slices.Contains(transactionKinds, v) {
			return p, httpx.ValidationFailed("Unknown kind " + strconv.Quote(v) + ".")
		}
		p.Kind = &v
	}
	from, err := parseDay(f.From, "from")
	if err != nil {
		return p, err
	}
	to, err := parseDay(f.To, "to")
	if err != nil {
		return p, err
	}
	if from != nil && to != nil && to.Before(*from) {
		return p, httpx.ValidationFailed("The end date is before the start date.")
	}
	p.FromAt = from
	if to != nil {
		until := to.AddDate(0, 0, 1)
		p.UntilAt = &until
	}
	if v := strings.TrimSpace(f.Cursor); v != "" {
		at, id, err := decodeCursor(v)
		if err != nil {
			return p, httpx.ValidationFailed("This page link has expired. Start the search again.")
		}
		p.CursorAt, p.CursorID = &at, &id
	}
	return p, nil
}

// parseDay reads YYYY-MM-DD as the start of that day in Addis Ababa.
func parseDay(raw, name string) (*time.Time, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return nil, nil
	}
	d, err := time.ParseInLocation(time.DateOnly, v, addis)
	if err != nil {
		return nil, httpx.ValidationFailed(name + " must be a date like 2026-12-03.")
	}
	return &d, nil
}

func encodeCursor(at time.Time, id uuid.UUID) string {
	raw := strconv.FormatInt(at.UnixNano(), 10) + "." + id.String()
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeCursor(s string) (time.Time, uuid.UUID, error) {
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return time.Time{}, uuid.Nil, err
	}
	nanos, rawID, ok := strings.Cut(string(raw), ".")
	if !ok {
		return time.Time{}, uuid.Nil, errors.New("cursor: missing id")
	}
	n, err := strconv.ParseInt(nanos, 10, 64)
	if err != nil {
		return time.Time{}, uuid.Nil, err
	}
	id, err := uuid.Parse(rawID)
	if err != nil {
		return time.Time{}, uuid.Nil, err
	}
	return time.Unix(0, n).UTC(), id, nil
}

func party(walletID, userID *uuid.UUID, name *string) *TxParty {
	if walletID == nil || userID == nil || name == nil {
		return nil
	}
	return &TxParty{UserID: *userID, DisplayName: *name, WalletID: *walletID}
}

// GetTransaction loads one transaction with every journal posted for it and
// the provider payment behind it, if there is one.
func (s *Service) GetTransaction(ctx context.Context, id uuid.UUID) (TxDetail, error) {
	t, err := s.q.GetTransactionDetail(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return TxDetail{}, transactionNotFound()
		}
		return TxDetail{}, err
	}
	out := TxDetail{
		Transaction: TxRecord{
			TxSummary: TxSummary{
				ID: t.ID, Reference: t.Reference, Kind: t.Kind, Status: t.Status,
				AmountMinor: t.AmountMinor, FeeMinor: t.FeeMinor, Currency: t.Currency,
				CreatedAt: t.CreatedAt, CompletedAt: t.CompletedAt,
				From: party(t.FromWalletID, t.FromUserID, t.FromName),
				To:   party(t.ToWalletID, t.ToUserID, t.ToName),
			},
			Note: t.Note,
		},
	}
	if t.InitiatorUserID != nil && t.InitiatorName != nil {
		out.Transaction.Initiator = &TxPerson{UserID: *t.InitiatorUserID, DisplayName: *t.InitiatorName}
	}

	journals, err := s.q.ListTransactionJournals(ctx, &id)
	if err != nil {
		return TxDetail{}, err
	}
	ids := make([]uuid.UUID, 0, len(journals))
	for _, j := range journals {
		ids = append(ids, j.ID)
	}
	lines, err := s.q.ListJournalLines(ctx, ids)
	if err != nil {
		return TxDetail{}, err
	}
	out.Journals = buildJournals(journals, lines)

	pay, err := s.q.GetTransactionProviderPayment(ctx, id)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		return TxDetail{}, err
	default:
		out.ProviderPayment = &ProviderPayment{
			ID: pay.ID, Provider: pay.Provider, Direction: pay.Direction, ProviderRef: pay.ProviderRef,
			Status: pay.Status, AmountMinor: pay.AmountMinor, Currency: pay.Currency,
			CreatedAt: pay.CreatedAt, UpdatedAt: pay.UpdatedAt,
		}
	}
	return out, nil
}

// buildJournals groups posting rows under their journals and adds up both
// columns. The database already refuses an unbalanced journal; the totals
// let a person check that for themselves.
func buildJournals(journals []admindb.ListTransactionJournalsRow, lines []admindb.ListJournalLinesRow) []Journal {
	byJournal := make(map[uuid.UUID][]admindb.ListJournalLinesRow, len(journals))
	for _, l := range lines {
		byJournal[l.JournalID] = append(byJournal[l.JournalID], l)
	}
	reversedBy := make(map[uuid.UUID]uuid.UUID)
	for _, j := range journals {
		if j.ReversesJournalID != nil {
			reversedBy[*j.ReversesJournalID] = j.ID
		}
	}
	out := make([]Journal, 0, len(journals))
	for _, j := range journals {
		journal := Journal{
			ID: j.ID, Kind: j.Kind, Description: j.Description,
			ReversesJournalID: j.ReversesJournalID, CreatedAt: j.CreatedAt,
		}
		if rev, ok := reversedBy[j.ID]; ok {
			journal.ReversedByJournalID = &rev
		}
		journal.Lines, journal.Totals = journalLines(byJournal[j.ID])
		journal.Balanced = balanced(journal.Lines, journal.Totals)
		out = append(out, journal)
	}
	return out
}

func journalLines(rows []admindb.ListJournalLinesRow) ([]JournalLine, []JournalTotal) {
	lines := make([]JournalLine, 0, len(rows))
	totals := []JournalTotal{}
	index := map[string]int{}
	for _, r := range rows {
		amount := r.AmountMinor
		line := JournalLine{
			ID: r.ID,
			Account: LedgerAccount{
				ID: r.AccountID, Code: r.AccountCode, Type: r.AccountType,
				OwnerUserID: r.OwnerUserID, OwnerName: r.OwnerName, MerchantName: r.MerchantName,
			},
			Currency: r.Currency,
		}
		if r.OwnerUserID != nil {
			after := r.BalanceAfterMinor
			line.BalanceAfterMinor = &after
		}
		i, ok := index[r.Currency]
		if !ok {
			i = len(totals)
			index[r.Currency] = i
			totals = append(totals, JournalTotal{Currency: r.Currency})
		}
		if r.Direction == "debit" {
			line.DebitMinor = &amount
			totals[i].DebitMinor += amount
		} else {
			line.CreditMinor = &amount
			totals[i].CreditMinor += amount
		}
		lines = append(lines, line)
	}
	for i := range totals {
		totals[i].NetMinor = totals[i].DebitMinor - totals[i].CreditMinor
	}
	return lines, totals
}

// balanced is true when the journal has both sides and every currency's
// debits equal its credits.
func balanced(lines []JournalLine, totals []JournalTotal) bool {
	if len(lines) < 2 || len(totals) == 0 {
		return false
	}
	for _, t := range totals {
		if t.NetMinor != 0 {
			return false
		}
	}
	return true
}

func transactionNotFound() *httpx.Error {
	return httpx.NotFound("Transaction not found.")
}