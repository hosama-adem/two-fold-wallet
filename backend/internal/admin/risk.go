package admin

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
)

const (
	ActionRiskReleased = "risk.released"
	ActionRiskRejected = "risk.rejected"

	riskOpen      = "open"
	riskCleared   = "cleared"
	riskConfirmed = "confirmed"
	outcomeHold   = "hold"
	outcomeFlag   = "flag"
)

// RiskFilter selects the queue. Empty status means open. Empty outcome means both.
type RiskFilter struct {
	Status  string
	Outcome string
	Query   string
}

// RiskCustomer is the person the flag is about.
type RiskCustomer struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"display_name"`
	Handle      *string   `json:"handle"`
	Phone       string    `json:"phone"`
}

// RiskRule is one rule that fired on the decision.
type RiskRule struct {
	Code    string `json:"code"`
	Version string `json:"version"`
	Outcome string `json:"outcome"`
	Detail  string `json:"detail"`
}

// RiskFlag is one row in the queue.
type RiskFlag struct {
	ID                uuid.UUID    `json:"id"`
	Status            string       `json:"status"`
	Outcome           string       `json:"outcome"`
	AmountMinor       int64        `json:"amount_minor"`
	Currency          string       `json:"currency"`
	CreatedAt         time.Time    `json:"created_at"`
	ResolvedAt        *time.Time   `json:"resolved_at"`
	Reference         *string      `json:"reference"`
	TransactionID     *uuid.UUID   `json:"transaction_id"`
	TransactionStatus *string      `json:"transaction_status"`
	TransactionKind   *string      `json:"transaction_kind"`
	HoldStatus        *string      `json:"hold_status"`
	Held              bool         `json:"held"`
	Customer          RiskCustomer `json:"customer"`
	Rules             []RiskRule   `json:"rules"`
}

// RiskHistory is one recent payment for the flagged customer.
type RiskHistory struct {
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

// RiskFlagDetail is the review screen: rules, the hold, and recent history.
type RiskFlagDetail struct {
	RiskFlag
	Notes           *string       `json:"notes"`
	Resolution      *string       `json:"resolution"`
	FeeMinor        int64         `json:"fee_minor"`
	HoldAmountMinor int64         `json:"hold_amount_minor"`
	TransactionNote *string       `json:"transaction_note"`
	RecipientName   *string       `json:"recipient_name"`
	RecipientHandle *string       `json:"recipient_handle"`
	ResolverName    *string       `json:"resolver_name"`
	History         []RiskHistory `json:"history"`
}

// RiskResult is a release or reject, with the audit row committed beside it.
type RiskResult struct {
	Flag    RiskFlagDetail `json:"flag"`
	AuditID uuid.UUID      `json:"audit_id"`
	// Effect is completed (journal posted once), refunded (hold returned),
	// or noted (the payment had already settled; only the flag moved).
	Effect string `json:"effect"`
}

// ListRiskFlags handles GET /admin/v1/risk/flags.
func (h *Handler) ListRiskFlags(c *gin.Context) {
	items, err := h.svc.ListRiskFlags(c.Request.Context(), RiskFilter{
		Status: c.Query("status"), Outcome: c.Query("outcome"), Query: c.Query("q"),
	})
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// GetRiskFlag handles GET /admin/v1/risk/flags/:id.
func (h *Handler) GetRiskFlag(c *gin.Context) {
	id, ok := pathID(c, httpx.NotFound("Risk flag not found."))
	if !ok {
		return
	}
	out, err := h.svc.GetRiskFlag(c.Request.Context(), id)
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// ReleaseRiskFlag handles POST /admin/v1/risk/flags/:id/release.
func (h *Handler) ReleaseRiskFlag(c *gin.Context) { h.decideRisk(c, true) }

// RejectRiskFlag handles POST /admin/v1/risk/flags/:id/reject.
func (h *Handler) RejectRiskFlag(c *gin.Context) { h.decideRisk(c, false) }

func (h *Handler) decideRisk(c *gin.Context, release bool) {
	id, ok := pathID(c, httpx.NotFound("Risk flag not found."))
	if !ok {
		return
	}
	var in ReasonInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	out, err := h.svc.DecideRiskFlag(c.Request.Context(), p, id, release, in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// ListRiskFlags returns the queue. Open items are oldest first.
func (s *Service) ListRiskFlags(ctx context.Context, f RiskFilter) ([]RiskFlag, error) {
	params, err := riskListParams(f)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.ListRiskFlags(ctx, params)
	if err != nil {
		return nil, err
	}
	items := make([]RiskFlag, 0, len(rows))
	for _, row := range rows {
		item, err := flagFromList(row)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, nil
}

// GetRiskFlag returns one flag with the rules that fired and recent history.
func (s *Service) GetRiskFlag(ctx context.Context, id uuid.UUID) (RiskFlagDetail, error) {
	row, err := s.q.GetRiskFlag(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return RiskFlagDetail{}, httpx.NotFound("Risk flag not found.")
		}
		return RiskFlagDetail{}, err
	}
	return s.detailFrom(ctx, s.q, row)
}

// DecideRiskFlag releases or rejects one open flag.
//
// Release of a hold completes the payment exactly once. Reject of a hold
// returns the reserved amount and posts no journal. A flag whose payment
// already settled only changes the flag. Both write an audit row.
func (s *Service) DecideRiskFlag(
	ctx context.Context,
	p Principal,
	id uuid.UUID,
	release bool,
	in ReasonInput,
	meta Meta,
) (RiskResult, error) {
	reason, err := validReason(in.Reason)
	if err != nil {
		return RiskResult{}, err
	}
	auditID, err := uuid.NewV7()
	if err != nil {
		return RiskResult{}, err
	}

	var out RiskResult
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		locked, err := q.LockRiskFlag(ctx, id)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return httpx.NotFound("Risk flag not found.")
			}
			return err
		}
		if locked.Status != riskOpen {
			return riskAlreadyDecided()
		}

		status := riskConfirmed
		action := ActionRiskRejected
		effect := "noted"
		if release {
			status = riskCleared
			action = ActionRiskReleased
		}

		var txnStatus string
		if locked.Outcome == outcomeHold {
			if locked.TransactionID == nil {
				return httpx.Internal("Held payment is missing its transfer.")
			}
			settle := transfer.SettleRefund
			effect = "refunded"
			if release {
				settle = transfer.SettleComplete
				effect = "completed"
			}
			settled, err := transfer.NewService(s.pool).SettleHeld(ctx, tx, *locked.TransactionID, settle)
			if err != nil {
				if errors.Is(err, transfer.ErrHeldSettled) {
					return riskAlreadySettled()
				}
				return err
			}
			txnStatus = settled.Status
		}

		now := s.now()
		n, err := q.ResolveRiskFlag(ctx, admindb.ResolveRiskFlagParams{
			ID: id, Status: status, Notes: &reason, ResolvedBy: &p.StaffID, ResolvedAt: &now,
		})
		if err != nil {
			return err
		}
		if n != 1 {
			return riskAlreadyDecided()
		}

		if err := s.audit.RecordTx(ctx, tx, s.staffEntry(p, meta, audit.Entry{
			ID:         auditID,
			Action:     action,
			TargetType: "risk_flag",
			TargetID:   &id,
			Summary: map[string]any{
				"user_id":        locked.UserID,
				"outcome":        locked.Outcome,
				"effect":         effect,
				"notes":          reason,
				"transaction_id": locked.TransactionID,
				"before":         map[string]any{"status": riskOpen},
				"after":          map[string]any{"status": status, "transaction_status": txnStatus},
			},
		})); err != nil {
			return err
		}

		row, err := q.GetRiskFlag(ctx, id)
		if err != nil {
			return err
		}
		detail, err := s.detailFrom(ctx, q, row)
		if err != nil {
			return err
		}
		out = RiskResult{Flag: detail, AuditID: auditID, Effect: effect}
		return nil
	})
	return out, err
}

func (s *Service) detailFrom(ctx context.Context, q *admindb.Queries, row admindb.GetRiskFlagRow) (RiskFlagDetail, error) {
	rules, err := decodeRules(row.RulesFired)
	if err != nil {
		return RiskFlagDetail{}, err
	}
	fee := int64(0)
	if row.FeeMinor != nil {
		fee = *row.FeeMinor
	}
	history, err := q.ListRiskHistory(ctx, row.UserID)
	if err != nil {
		return RiskFlagDetail{}, err
	}
	items := make([]RiskHistory, 0, len(history))
	for _, h := range history {
		items = append(items, RiskHistory{
			ID: h.ID, Reference: h.Reference, Kind: h.Kind, Status: h.Status,
			Direction: h.Direction, AmountMinor: h.AmountMinor, FeeMinor: h.FeeMinor,
			Currency: h.Currency, CreatedAt: h.CreatedAt,
		})
	}
	return RiskFlagDetail{
		RiskFlag: RiskFlag{
			ID: row.ID, Status: row.Status, Outcome: row.Outcome,
			AmountMinor: row.AmountMinor, Currency: row.Currency,
			CreatedAt: row.CreatedAt, ResolvedAt: row.ResolvedAt,
			Reference: row.Reference, TransactionID: row.TransactionID,
			TransactionStatus: row.TransactionStatus, TransactionKind: row.TransactionKind,
			HoldStatus: emptyAsNil(row.HoldStatus), Held: row.HoldStatus == "pending",
			Customer: RiskCustomer{
				ID: row.UserID, DisplayName: row.CustomerName,
				Handle: row.CustomerHandle, Phone: row.CustomerPhone,
			},
			Rules: rules,
		},
		Notes: row.Notes, Resolution: row.Resolution, FeeMinor: fee,
		HoldAmountMinor: row.HoldAmountMinor, TransactionNote: row.TransactionNote,
		RecipientName: row.RecipientName, RecipientHandle: row.RecipientHandle,
		ResolverName: row.ResolverName, History: items,
	}, nil
}

func flagFromList(row admindb.ListRiskFlagsRow) (RiskFlag, error) {
	rules, err := decodeRules(row.RulesFired)
	if err != nil {
		return RiskFlag{}, err
	}
	return RiskFlag{
		ID: row.ID, Status: row.Status, Outcome: row.Outcome,
		AmountMinor: row.AmountMinor, Currency: row.Currency,
		CreatedAt: row.CreatedAt, ResolvedAt: row.ResolvedAt,
		Reference: row.Reference, TransactionID: row.TransactionID,
		TransactionStatus: row.TransactionStatus, TransactionKind: row.TransactionKind,
		HoldStatus: emptyAsNil(row.HoldStatus), Held: row.HoldStatus == "pending",
		Customer: RiskCustomer{
			ID: row.CustomerID, DisplayName: row.CustomerName,
			Handle: row.CustomerHandle, Phone: row.CustomerPhone,
		},
		Rules: rules,
	}, nil
}

func decodeRules(raw json.RawMessage) ([]RiskRule, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return []RiskRule{}, nil
	}
	var rules []RiskRule
	if err := json.Unmarshal(raw, &rules); err != nil {
		return nil, httpx.Internal("Could not read the rules on this decision.")
	}
	if rules == nil {
		rules = []RiskRule{}
	}
	return rules, nil
}

func emptyAsNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func riskListParams(f RiskFilter) (admindb.ListRiskFlagsParams, error) {
	status := strings.TrimSpace(f.Status)
	if status == "" {
		status = riskOpen
	}
	switch status {
	case riskOpen, riskCleared, riskConfirmed:
	default:
		return admindb.ListRiskFlagsParams{}, httpx.ValidationFailed("Status must be open, cleared, or confirmed.")
	}
	outcome := strings.TrimSpace(f.Outcome)
	switch outcome {
	case "", outcomeHold, outcomeFlag:
	default:
		return admindb.ListRiskFlagsParams{}, httpx.ValidationFailed("Outcome must be hold or flag.")
	}
	return admindb.ListRiskFlagsParams{
		Status: status, Outcome: outcome, Term: likeTerm(f.Query), Newest: status != riskOpen,
	}, nil
}

func likeTerm(raw string) string {
	raw = strings.TrimSpace(raw)
	if utf8.RuneCountInString(raw) > 80 {
		raw = string([]rune(raw)[:80])
	}
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(raw)
}
