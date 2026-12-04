package admin

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// Audit actions for a manual correction. Creating, approving, and rejecting
// are three different rows. Only approval posts a journal.
const (
	ActionAdjustmentCreated  = "adjustment.created"
	ActionAdjustmentApproved = "adjustment.approved"
	ActionAdjustmentRejected = "adjustment.rejected"
)

const (
	adjustmentPending  = "pending"
	adjustmentApproved = "approved"
	adjustmentRejected = "rejected"

	minNarrative  = 3
	maxNarrative  = 500
	maxEvidence   = 500
	maxDraftLines = 12

	referenceAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
)

// AdjustmentDraft is a balanced set of lines. Saving it does not move money.
type AdjustmentDraft struct {
	Reason      string      `json:"reason"`
	EvidenceURL string      `json:"evidence_url"`
	Currency    string      `json:"currency"`
	Lines       []DraftLine `json:"lines"`
}

// DraftLine is one side of a draft. The amount is minor units and positive.
type DraftLine struct {
	AccountID   uuid.UUID `json:"account_id"`
	Direction   string    `json:"direction"`
	AmountMinor int64     `json:"amount_minor"`
}

// AdjustmentActor is the staff member who drafted or decided.
type AdjustmentActor struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"display_name"`
}

// AdjustmentLine is one draft line, with the account a person can read.
type AdjustmentLine struct {
	Account     LedgerAccount `json:"account"`
	Direction   string        `json:"direction"`
	AmountMinor int64         `json:"amount_minor"`
	Currency    string        `json:"currency"`
}

// Adjustment is a maker-checker draft. Pending and rejected rows have no
// journal. An approved row's journal is the posting that moved the books.
type Adjustment struct {
	ID             uuid.UUID        `json:"id"`
	Status         string           `json:"status"`
	Reason         string           `json:"reason"`
	EvidenceURL    *string          `json:"evidence_url"`
	Currency       string           `json:"currency"`
	AmountMinor    int64            `json:"amount_minor"`
	Lines          []AdjustmentLine `json:"lines"`
	CreatedBy      AdjustmentActor  `json:"created_by"`
	DecidedBy      *AdjustmentActor `json:"decided_by"`
	DecisionReason *string          `json:"decision_reason"`
	JournalID      *uuid.UUID       `json:"journal_id"`
	TransactionID  *uuid.UUID       `json:"transaction_id"`
	CreatedAt      time.Time        `json:"created_at"`
	DecidedAt      *time.Time       `json:"decided_at"`
}

// AdjustmentResult is a write and the audit row committed with it.
type AdjustmentResult struct {
	Adjustment Adjustment `json:"adjustment"`
	AuditID    uuid.UUID  `json:"audit_id"`
}

type storedLine struct {
	AccountID   uuid.UUID `json:"account_id"`
	Direction   string    `json:"direction"`
	AmountMinor int64     `json:"amount_minor"`
}

type preparedDraft struct {
	Reason      string
	EvidenceURL *string
	Currency    string
	AmountMinor int64
	Lines       []storedLine
	Raw         json.RawMessage
	Journal     ledger.Journal
}

type adjustmentView struct {
	ID             uuid.UUID
	Status         string
	Reason         string
	EvidenceURL    *string
	Currency       string
	AmountMinor    int64
	Lines          json.RawMessage
	CreatedBy      uuid.UUID
	CreatorName    string
	DecidedBy      *uuid.UUID
	DeciderName    *string
	DecisionReason *string
	JournalID      *uuid.UUID
	TransactionID  *uuid.UUID
	CreatedAt      time.Time
	DecidedAt      *time.Time
}

// ListAdjustments returns one queue. Pending is oldest first.
func (s *Service) ListAdjustments(ctx context.Context, status string) ([]Adjustment, error) {
	switch status {
	case "", adjustmentPending:
		status = adjustmentPending
	case adjustmentApproved, adjustmentRejected:
	default:
		return nil, httpx.ValidationFailed("status must be pending, approved, or rejected.")
	}
	rows, err := s.q.ListAdjustments(ctx, status)
	if err != nil {
		return nil, err
	}
	views := make([]adjustmentView, 0, len(rows))
	for _, r := range rows {
		views = append(views, adjustmentView{
			ID: r.ID, Status: r.Status, Reason: r.Reason, EvidenceURL: r.EvidenceUrl,
			Currency: r.Currency, AmountMinor: r.AmountMinor, Lines: r.Lines,
			CreatedBy: r.CreatedBy, CreatorName: r.CreatorName, DecidedBy: r.DecidedBy,
			DeciderName: r.DeciderName, DecisionReason: r.DecisionReason,
			JournalID: r.JournalID, TransactionID: r.TransactionID,
			CreatedAt: r.CreatedAt, DecidedAt: r.DecidedAt,
		})
	}
	return s.presentAdjustments(ctx, s.q, views)
}

// GetAdjustment returns one draft, including its lines.
func (s *Service) GetAdjustment(ctx context.Context, id uuid.UUID) (Adjustment, error) {
	row, err := s.q.GetAdjustmentView(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Adjustment{}, adjustmentNotFound()
		}
		return Adjustment{}, err
	}
	items, err := s.presentAdjustments(ctx, s.q, []adjustmentView{viewFromGet(row)})
	if err != nil || len(items) == 0 {
		return Adjustment{}, err
	}
	return items[0], nil
}

// CreateAdjustment stores a balanced draft and an audit row. It does not post.
func (s *Service) CreateAdjustment(ctx context.Context, p Principal, in AdjustmentDraft, meta Meta) (AdjustmentResult, error) {
	draft, err := prepareDraft(in)
	if err != nil {
		return AdjustmentResult{}, err
	}
	if err := s.accountsMatch(ctx, s.q, draft); err != nil {
		return AdjustmentResult{}, err
	}
	if s.audit == nil {
		return AdjustmentResult{}, httpx.Internal("Audit log is not configured.")
	}
	id, err := uuid.NewV7()
	if err != nil {
		return AdjustmentResult{}, err
	}
	auditID, err := uuid.NewV7()
	if err != nil {
		return AdjustmentResult{}, err
	}

	var out Adjustment
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		if _, err := q.InsertAdjustment(ctx, admindb.InsertAdjustmentParams{
			ID: id, Reason: draft.Reason, EvidenceUrl: draft.EvidenceURL,
			Currency: draft.Currency, AmountMinor: draft.AmountMinor, Lines: draft.Raw,
			CreatedBy: p.StaffID, CreatedAt: s.now(),
		}); err != nil {
			return mapAdjustmentWrite(err)
		}
		if err := s.audit.RecordTx(ctx, tx, s.staffEntry(p, meta, audit.Entry{
			ID: auditID, Action: ActionAdjustmentCreated, TargetType: "adjustment", TargetID: &id,
			Summary: map[string]any{
				"reason":       draft.Reason,
				"currency":     draft.Currency,
				"amount_minor": draft.AmountMinor,
				"line_count":   len(draft.Lines),
				"evidence_url": draft.EvidenceURL,
				"before":       map[string]any{"status": "none"},
				"after":        map[string]any{"status": adjustmentPending},
			},
		})); err != nil {
			return err
		}
		view, err := q.GetAdjustmentView(ctx, id)
		if err != nil {
			return err
		}
		items, err := s.presentAdjustments(ctx, q, []adjustmentView{viewFromGet(view)})
		if err != nil {
			return err
		}
		out = items[0]
		return nil
	})
	if err != nil {
		return AdjustmentResult{}, err
	}
	return AdjustmentResult{Adjustment: out, AuditID: auditID}, nil
}

// ApproveAdjustment posts the draft as a balanced journal when the caller
// is not the person who wrote it.
func (s *Service) ApproveAdjustment(ctx context.Context, p Principal, id uuid.UUID, in ReasonInput, meta Meta) (AdjustmentResult, error) {
	return s.decideAdjustment(ctx, p, id, true, in, meta)
}

// RejectAdjustment closes a draft without posting. The caller still cannot
// be the person who wrote it.
func (s *Service) RejectAdjustment(ctx context.Context, p Principal, id uuid.UUID, in ReasonInput, meta Meta) (AdjustmentResult, error) {
	return s.decideAdjustment(ctx, p, id, false, in, meta)
}

func (s *Service) decideAdjustment(ctx context.Context, p Principal, id uuid.UUID, approve bool, in ReasonInput, meta Meta) (AdjustmentResult, error) {
	reason, err := validReason(in.Reason)
	if err != nil {
		return AdjustmentResult{}, err
	}
	if s.audit == nil {
		return AdjustmentResult{}, httpx.Internal("Audit log is not configured.")
	}
	auditID, err := uuid.NewV7()
	if err != nil {
		return AdjustmentResult{}, err
	}

	var out Adjustment
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		row, err := q.LockAdjustment(ctx, id)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return adjustmentNotFound()
			}
			return err
		}
		if row.Status != adjustmentPending {
			return adjustmentDecided(row.Status)
		}
		// Four eyes, before any journal exists. The same predicate is a
		// CHECK on the row, so a query that skips this service still fails.
		if row.CreatedBy == p.StaffID {
			return selfApproval()
		}

		now := s.now()
		decidedBy := p.StaffID
		action := ActionAdjustmentRejected
		after := map[string]any{"status": adjustmentRejected}
		if approve {
			journalID, txID, err := s.postAdjustment(ctx, tx, q, row, now)
			if err != nil {
				return err
			}
			if _, err := q.MarkAdjustmentApproved(ctx, admindb.MarkAdjustmentApprovedParams{
				DecidedBy: &decidedBy, DecisionReason: &reason,
				JournalID: &journalID, TransactionID: &txID,
				DecidedAt: &now, ID: id,
			}); err != nil {
				return mapAdjustmentWrite(err)
			}
			action = ActionAdjustmentApproved
			after = map[string]any{
				"status":         adjustmentApproved,
				"journal_id":     journalID,
				"transaction_id": txID,
			}
		} else if _, err := q.MarkAdjustmentRejected(ctx, admindb.MarkAdjustmentRejectedParams{
			DecidedBy: &decidedBy, DecisionReason: &reason, DecidedAt: &now, ID: id,
		}); err != nil {
			return mapAdjustmentWrite(err)
		}

		if err := s.audit.RecordTx(ctx, tx, s.staffEntry(p, meta, audit.Entry{
			ID: auditID, Action: action, TargetType: "adjustment", TargetID: &id,
			Summary: map[string]any{
				"reason":       reason,
				"draft_reason": row.Reason,
				"currency":     row.Currency,
				"amount_minor": row.AmountMinor,
				"before":       map[string]any{"status": adjustmentPending},
				"after":        after,
			},
		})); err != nil {
			return err
		}
		view, err := q.GetAdjustmentView(ctx, id)
		if err != nil {
			return err
		}
		items, err := s.presentAdjustments(ctx, q, []adjustmentView{viewFromGet(view)})
		if err != nil {
			return err
		}
		out = items[0]
		return nil
	})
	if err != nil {
		if errors.Is(err, ledger.ErrNegativeBalance) {
			return AdjustmentResult{}, adjustmentOverdraw()
		}
		return AdjustmentResult{}, err
	}
	return AdjustmentResult{Adjustment: out, AuditID: auditID}, nil
}

// postAdjustment inserts the business record and posts the journal.
// A frozen wallet is still adjustable: a correction is how finance repairs
// the books, and freeze is enforced on customer money paths.
func (s *Service) postAdjustment(ctx context.Context, tx pgx.Tx, q *admindb.Queries, row admindb.Adjustment, now time.Time) (uuid.UUID, uuid.UUID, error) {
	draft, err := journalFromStored(row.Currency, row.Lines)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	if draft.AmountMinor != row.AmountMinor || draft.Currency != row.Currency {
		return uuid.Nil, uuid.Nil, httpx.ValidationFailed("This draft's lines no longer balance, so it was not posted.")
	}
	txID, err := insertAdjustmentTransaction(ctx, q, row.AmountMinor, row.Currency, row.Reason, now)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	journalID, err := ledger.Post(ctx, tx, draft.Journal.WithDescription(row.Reason).WithTransactionID(txID))
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	n, err := q.CompleteAdjustmentTransaction(ctx, admindb.CompleteAdjustmentTransactionParams{
		ID: txID, CompletedAt: &now,
	})
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	if n != 1 {
		return uuid.Nil, uuid.Nil, fmt.Errorf("adjustment: transaction %s was not pending", txID)
	}
	eventID, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	note := row.Reason
	if err := q.InsertAdjustmentEvent(ctx, admindb.InsertAdjustmentEventParams{
		ID: eventID, TransactionID: txID, Reason: &note, CreatedAt: now,
	}); err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	return journalID, txID, nil
}

// SearchAccounts finds platform buckets, and wallets once there is a term.
func (s *Service) SearchAccounts(ctx context.Context, raw string) ([]LedgerAccount, error) {
	term := strings.TrimSpace(raw)
	if utf8.RuneCountInString(term) > 80 {
		return nil, httpx.ValidationFailed("Search for a shorter name or account code.")
	}
	var id *uuid.UUID
	if parsed, err := uuid.Parse(term); err == nil {
		id = &parsed
	}
	rows, err := s.q.SearchLedgerAccounts(ctx, admindb.SearchLedgerAccountsParams{
		Term: escapeLike(term), ID: id,
	})
	if err != nil {
		return nil, err
	}
	out := make([]LedgerAccount, 0, len(rows))
	for _, r := range rows {
		out = append(out, LedgerAccount{
			ID: r.ID, Code: r.Code, Type: r.Type,
			OwnerUserID: r.OwnerUserID, OwnerName: r.OwnerName, MerchantName: r.MerchantName,
		})
	}
	return out, nil
}

func (s *Service) accountsMatch(ctx context.Context, q *admindb.Queries, draft preparedDraft) error {
	ids := uniqueAccountIDs(draft.Lines)
	rows, err := q.GetLedgerAccounts(ctx, ids)
	if err != nil {
		return err
	}
	byID := make(map[uuid.UUID]admindb.GetLedgerAccountsRow, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	if len(byID) != len(ids) {
		return httpx.ValidationFailed("One of these accounts does not exist.")
	}
	for _, line := range draft.Lines {
		acct := byID[line.AccountID]
		if acct.Currency != draft.Currency {
			return httpx.ValidationFailed(fmt.Sprintf("%s is %s. This draft is %s.", acct.Code, acct.Currency, draft.Currency))
		}
	}
	return nil
}

func (s *Service) presentAdjustments(ctx context.Context, q *admindb.Queries, views []adjustmentView) ([]Adjustment, error) {
	if len(views) == 0 {
		return []Adjustment{}, nil
	}
	seen := map[uuid.UUID]struct{}{}
	var ids []uuid.UUID
	decoded := make([][]storedLine, len(views))
	for i, v := range views {
		lines, err := decodeLines(v.Lines)
		if err != nil {
			return nil, err
		}
		decoded[i] = lines
		for _, line := range lines {
			if _, ok := seen[line.AccountID]; ok {
				continue
			}
			seen[line.AccountID] = struct{}{}
			ids = append(ids, line.AccountID)
		}
	}
	rows, err := q.GetLedgerAccounts(ctx, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[uuid.UUID]admindb.GetLedgerAccountsRow, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}

	out := make([]Adjustment, 0, len(views))
	for i, v := range views {
		lines := make([]AdjustmentLine, 0, len(decoded[i]))
		for _, line := range decoded[i] {
			acct, ok := byID[line.AccountID]
			if !ok {
				return nil, httpx.Internal("An adjustment names an account that no longer exists.")
			}
			lines = append(lines, AdjustmentLine{
				Account: LedgerAccount{
					ID: acct.ID, Code: acct.Code, Type: acct.Type,
					OwnerUserID: acct.OwnerUserID, OwnerName: acct.OwnerName, MerchantName: acct.MerchantName,
				},
				Direction: line.Direction, AmountMinor: line.AmountMinor, Currency: v.Currency,
			})
		}
		item := Adjustment{
			ID: v.ID, Status: v.Status, Reason: v.Reason, EvidenceURL: v.EvidenceURL,
			Currency: v.Currency, AmountMinor: v.AmountMinor, Lines: lines,
			CreatedBy:      AdjustmentActor{ID: v.CreatedBy, DisplayName: v.CreatorName},
			DecisionReason: v.DecisionReason, JournalID: v.JournalID, TransactionID: v.TransactionID,
			CreatedAt: v.CreatedAt, DecidedAt: v.DecidedAt,
		}
		if v.DecidedBy != nil {
			name := ""
			if v.DeciderName != nil {
				name = *v.DeciderName
			}
			item.DecidedBy = &AdjustmentActor{ID: *v.DecidedBy, DisplayName: name}
		}
		out = append(out, item)
	}
	return out, nil
}

func viewFromGet(r admindb.GetAdjustmentViewRow) adjustmentView {
	return adjustmentView{
		ID: r.ID, Status: r.Status, Reason: r.Reason, EvidenceURL: r.EvidenceUrl,
		Currency: r.Currency, AmountMinor: r.AmountMinor, Lines: r.Lines,
		CreatedBy: r.CreatedBy, CreatorName: r.CreatorName, DecidedBy: r.DecidedBy,
		DeciderName: r.DeciderName, DecisionReason: r.DecisionReason,
		JournalID: r.JournalID, TransactionID: r.TransactionID,
		CreatedAt: r.CreatedAt, DecidedAt: r.DecidedAt,
	}
}

func prepareDraft(in AdjustmentDraft) (preparedDraft, error) {
	reason, err := validNarrative(in.Reason)
	if err != nil {
		return preparedDraft{}, err
	}
	evidence, err := validEvidence(in.EvidenceURL)
	if err != nil {
		return preparedDraft{}, err
	}
	currency := strings.TrimSpace(in.Currency)
	if len(in.Lines) < 2 {
		return preparedDraft{}, httpx.ValidationFailed("A journal needs at least two lines.")
	}
	if len(in.Lines) > maxDraftLines {
		return preparedDraft{}, httpx.ValidationFailed(fmt.Sprintf("An adjustment can have at most %d lines.", maxDraftLines))
	}

	stored := make([]storedLine, 0, len(in.Lines))
	ledgerLines := make([]ledger.Line, 0, len(in.Lines))
	for _, line := range in.Lines {
		side, ok := sideOf(line.Direction)
		if !ok {
			return preparedDraft{}, httpx.ValidationFailed("Each line is a debit or a credit.")
		}
		money, err := ledger.NewMoney(line.AmountMinor, currency)
		if err != nil {
			return preparedDraft{}, httpx.ValidationFailed("Each amount is a positive number of santim, in a three-letter currency such as ETB.")
		}
		posted, err := ledger.NewLine(line.AccountID, side, money)
		if err != nil {
			return preparedDraft{}, httpx.ValidationFailed("Each line needs an account.")
		}
		stored = append(stored, storedLine{
			AccountID: line.AccountID, Direction: string(side), AmountMinor: line.AmountMinor,
		})
		ledgerLines = append(ledgerLines, posted)
	}
	journal, err := ledger.NewJournal(ledger.KindAdjustment, ledgerLines)
	if err != nil {
		if errors.Is(err, ledger.ErrUnbalanced) {
			return preparedDraft{}, httpx.ValidationFailed("Debits and credits must be equal. This draft is not a journal, so it was not saved.")
		}
		return preparedDraft{}, httpx.ValidationFailed("Debits and credits must be equal. This draft is not a journal, so it was not saved.")
	}
	raw, err := json.Marshal(stored)
	if err != nil {
		return preparedDraft{}, err
	}
	var debits int64
	for _, line := range stored {
		if line.Direction == string(ledger.Debit) {
			debits += line.AmountMinor
		}
	}
	return preparedDraft{
		Reason: reason, EvidenceURL: evidence, Currency: currency,
		AmountMinor: debits, Lines: stored, Raw: raw, Journal: journal,
	}, nil
}

func journalFromStored(currency string, raw json.RawMessage) (preparedDraft, error) {
	lines, err := decodeLines(raw)
	if err != nil {
		return preparedDraft{}, httpx.ValidationFailed("This draft's lines cannot be read, so it was not posted.")
	}
	in := AdjustmentDraft{Reason: "stored draft", Currency: currency}
	for _, line := range lines {
		in.Lines = append(in.Lines, DraftLine{
			AccountID: line.AccountID, Direction: line.Direction, AmountMinor: line.AmountMinor,
		})
	}
	return prepareDraft(in)
}

func decodeLines(raw json.RawMessage) ([]storedLine, error) {
	if len(raw) == 0 {
		return nil, errors.New("adjustment: empty lines")
	}
	var lines []storedLine
	if err := json.Unmarshal(raw, &lines); err != nil {
		return nil, err
	}
	return lines, nil
}

func uniqueAccountIDs(lines []storedLine) []uuid.UUID {
	seen := map[uuid.UUID]struct{}{}
	out := make([]uuid.UUID, 0, len(lines))
	for _, line := range lines {
		if _, ok := seen[line.AccountID]; ok {
			continue
		}
		seen[line.AccountID] = struct{}{}
		out = append(out, line.AccountID)
	}
	return out
}

func sideOf(raw string) (ledger.Side, bool) {
	switch strings.TrimSpace(raw) {
	case string(ledger.Debit):
		return ledger.Debit, true
	case string(ledger.Credit):
		return ledger.Credit, true
	default:
		return "", false
	}
}

func validNarrative(raw string) (string, error) {
	reason := strings.TrimSpace(raw)
	if n := utf8.RuneCountInString(reason); n < minNarrative || n > maxNarrative {
		return "", httpx.ValidationFailed(fmt.Sprintf("Give a reason of %d to %d characters.", minNarrative, maxNarrative))
	}
	return reason, nil
}

func validEvidence(raw string) (*string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(v) > maxEvidence || strings.ContainsAny(v, " \t\r\n") {
		return nil, httpx.ValidationFailed("Evidence must be an https link.")
	}
	u, err := url.ParseRequestURI(v)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return nil, httpx.ValidationFailed("Evidence must be an https link.")
	}
	return &v, nil
}

func insertAdjustmentTransaction(ctx context.Context, q *admindb.Queries, amount int64, currency, note string, now time.Time) (uuid.UUID, error) {
	var last error
	for range 5 {
		ref, err := newAdjustmentReference()
		if err != nil {
			return uuid.Nil, err
		}
		id, err := uuid.NewV7()
		if err != nil {
			return uuid.Nil, err
		}
		txID, err := q.InsertAdjustmentTransaction(ctx, admindb.InsertAdjustmentTransactionParams{
			ID: id, Reference: ref, AmountMinor: amount, Currency: currency, Note: &note, CreatedAt: now,
		})
		if err == nil {
			return txID, nil
		}
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "transactions_reference_unique" {
			last = err
			continue
		}
		return uuid.Nil, err
	}
	if last == nil {
		last = errors.New("adjustment: reference")
	}
	return uuid.Nil, last
}

func newAdjustmentReference() (string, error) {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("adjustment: reference entropy: %w", err)
	}
	chars := make([]byte, 8)
	for i, b := range buf {
		chars[i] = referenceAlphabet[int(b)%len(referenceAlphabet)]
	}
	return "AJ-" + string(chars[0:4]) + "-" + string(chars[4:8]), nil
}

func adjustmentNotFound() *httpx.Error {
	return httpx.NotFound("Adjustment not found.")
}

func mapAdjustmentWrite(err error) error {
	var he *httpx.Error
	if errors.As(err, &he) {
		return err
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
		return err
	}
	switch pgErr.ConstraintName {
	case "adjustments_decider_not_creator":
		return selfApproval()
	case "adjustments_lines_balanced", "adjustments_amount_positive":
		return httpx.ValidationFailed("Debits and credits must be equal. This draft is not a journal, so it was not saved.")
	case "adjustments_reason_length", "adjustments_decision_reason_length":
		return httpx.ValidationFailed(fmt.Sprintf("Give a reason of %d to %d characters.", minReasonRunes, maxReasonRunes))
	case "adjustments_evidence_https":
		return httpx.ValidationFailed("Evidence must be an https link.")
	default:
		return err
	}
}
