package audit

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/audit/auditdb"
)

const (
	ActorUser      = "user"
	ActorStaff     = "staff"
	ActorSystem    = "system"
	ActorAnonymous = "anonymous"

	ActionLoginSuccess  = "login.success"
	ActionLoginFailure  = "login.failure"
	ActionSessionRevoke = "session.revoke"
	ActionSessionLogout = "session.logout"
	ActionPINSet        = "pin.set"
	ActionPINChange     = "pin.change"
	ActionPINFailure    = "pin.failure"
	ActionPINLockout    = "pin.lockout"
)

// Entry is one append-only audit event.
type Entry struct {
	// ID is optional. A caller that sets it can hand the row id back to
	// whoever asked for the action; otherwise a fresh UUIDv7 is used.
	ID          uuid.UUID
	ActorUserID *uuid.UUID
	// ActorStaffID names a console actor. It implies ActorKind staff and is
	// never combined with ActorUserID.
	ActorStaffID *uuid.UUID
	ActorKind    string
	Action       string
	TargetType   string
	TargetID     *uuid.UUID
	Summary      map[string]any
	IP           string
	UserAgent    string
	RequestID    string
}

// Recorder writes audit_logs rows.
type Recorder struct {
	pool *pgxpool.Pool
	q    *auditdb.Queries
}

// NewRecorder builds an audit recorder on a pgx pool.
func NewRecorder(pool *pgxpool.Pool) *Recorder {
	return &Recorder{pool: pool, q: auditdb.New(pool)}
}

// Record inserts an audit row. Failures are returned to the caller (never swallow silently at this layer).
// ErrSecretSummary means a password, OTP, refresh token, PIN, or similar field was in the summary.
// That row is not written.
func (r *Recorder) Record(ctx context.Context, e Entry) error {
	return r.record(ctx, r.q, e)
}

// RecordTx inserts inside an existing transaction.
func (r *Recorder) RecordTx(ctx context.Context, tx pgx.Tx, e Entry) error {
	return r.record(ctx, r.q.WithTx(tx), e)
}

func (r *Recorder) record(ctx context.Context, q *auditdb.Queries, e Entry) error {
	id := e.ID
	if id == uuid.Nil {
		var err error
		if id, err = uuid.NewV7(); err != nil {
			return fmt.Errorf("audit id: %w", err)
		}
	}
	kind := e.ActorKind
	if e.ActorStaffID != nil {
		kind = ActorStaff
	}
	if kind == "" {
		if e.ActorUserID != nil {
			kind = ActorUser
		} else {
			kind = ActorAnonymous
		}
	}
	raw, err := prepareSummary(e.Summary)
	if err != nil {
		return err
	}
	var targetType *string
	if e.TargetType != "" {
		targetType = &e.TargetType
	}
	_, err = q.InsertAuditLog(ctx, auditdb.InsertAuditLogParams{
		ID:           id,
		ActorUserID:  e.ActorUserID,
		ActorStaffID: e.ActorStaffID,
		ActorKind:    kind,
		Action:       e.Action,
		TargetType:   targetType,
		TargetID:     e.TargetID,
		Summary:      raw,
		Ip:           optional(e.IP),
		UserAgent:    optional(e.UserAgent),
		RequestID:    optional(e.RequestID),
		CreatedAt:    time.Now().UTC(),
	})
	return err
}

// Pool exposes the pool for immutability tests.
func (r *Recorder) Pool() *pgxpool.Pool { return r.pool }

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
