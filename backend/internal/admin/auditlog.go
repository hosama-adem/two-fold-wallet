package admin

import (
	"context"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// AuditFilter narrows the append-only trail. Empty fields mean "all".
type AuditFilter struct {
	Q          string
	Action     string
	ActorKind  string
	TargetType string
	From       string
	To         string
	Cursor     string
}

// AuditEntry is one row of the trail, with the actor named when we know them.
type AuditEntry struct {
	ID         uuid.UUID       `json:"id"`
	ActorKind  string          `json:"actor_kind"`
	ActorName  *string         `json:"actor_name"`
	ActorRole  *string         `json:"actor_role"`
	ActorID    *uuid.UUID      `json:"actor_id"`
	Action     string          `json:"action"`
	TargetType *string         `json:"target_type"`
	TargetID   *uuid.UUID      `json:"target_id"`
	Summary    json.RawMessage `json:"summary"`
	RequestID  *string         `json:"request_id"`
	CreatedAt  time.Time       `json:"created_at"`
}

// AuditPage is one page of the trail, plus every action recorded so far.
type AuditPage struct {
	Items      []AuditEntry `json:"items"`
	NextCursor *string      `json:"next_cursor"`
	Actions    []string     `json:"actions"`
}

// ListAuditLogs returns the newest matching rows. Dates are Addis Ababa days,
// the same clock the transaction explorer uses.
func (s *Service) ListAuditLogs(ctx context.Context, f AuditFilter) (AuditPage, error) {
	params, err := s.auditParams(f)
	if err != nil {
		return AuditPage{}, err
	}
	rows, err := s.q.ListAuditLogs(ctx, params)
	if err != nil {
		return AuditPage{}, err
	}
	actions, err := s.q.ListAuditActions(ctx)
	if err != nil {
		return AuditPage{}, err
	}
	if actions == nil {
		actions = []string{}
	}

	page := AuditPage{Items: make([]AuditEntry, 0, min(len(rows), explorerPageSize)), Actions: actions}
	for i, r := range rows {
		if i == explorerPageSize {
			last := page.Items[len(page.Items)-1]
			next := encodeCursor(last.CreatedAt, last.ID)
			page.NextCursor = &next
			break
		}
		page.Items = append(page.Items, auditEntry(r))
	}
	return page, nil
}

func (s *Service) auditParams(f AuditFilter) (admindb.ListAuditLogsParams, error) {
	action := strings.TrimSpace(f.Action)
	if utf8.RuneCountInString(action) > 80 {
		return admindb.ListAuditLogsParams{}, httpx.ValidationFailed("That action name is too long.")
	}
	kind := strings.TrimSpace(f.ActorKind)
	switch kind {
	case "", audit.ActorUser, audit.ActorStaff, audit.ActorSystem, audit.ActorAnonymous:
	default:
		return admindb.ListAuditLogsParams{}, httpx.ValidationFailed("actor_kind must be user, staff, system, or anonymous.")
	}
	target := strings.TrimSpace(f.TargetType)
	if utf8.RuneCountInString(target) > 40 {
		return admindb.ListAuditLogsParams{}, httpx.ValidationFailed("That target type is too long.")
	}
	term := strings.TrimSpace(f.Q)
	if utf8.RuneCountInString(term) > 80 {
		return admindb.ListAuditLogsParams{}, httpx.ValidationFailed("Search for a shorter name or id.")
	}
	from, err := parseDay(f.From, "from")
	if err != nil {
		return admindb.ListAuditLogsParams{}, err
	}
	to, err := parseDay(f.To, "to")
	if err != nil {
		return admindb.ListAuditLogsParams{}, err
	}
	if from != nil && to != nil && to.Before(*from) {
		return admindb.ListAuditLogsParams{}, httpx.ValidationFailed("The end date is before the start date.")
	}
	p := admindb.ListAuditLogsParams{
		Action: action, ActorKind: kind, TargetType: target,
		Term: escapeLike(term), FromAt: from, RowLimit: explorerPageSize + 1,
	}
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

func auditEntry(r admindb.ListAuditLogsRow) AuditEntry {
	entry := AuditEntry{
		ID: r.ID, ActorKind: r.ActorKind, Action: r.Action,
		TargetType: r.TargetType, TargetID: r.TargetID,
		Summary: r.Summary, RequestID: r.RequestID, CreatedAt: r.CreatedAt,
	}
	if len(entry.Summary) == 0 {
		entry.Summary = json.RawMessage(`{}`)
	}
	switch r.ActorKind {
	case audit.ActorStaff:
		entry.ActorID = r.ActorStaffID
		entry.ActorName = r.StaffName
		entry.ActorRole = r.StaffRole
	case audit.ActorUser:
		entry.ActorID = r.ActorUserID
		entry.ActorName = r.UserName
	}
	return entry
}
