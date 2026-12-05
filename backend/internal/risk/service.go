package risk

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
	"github.com/hosama-adem/twofold/backend/internal/risk/riskdb"
)

// Input is one money movement to score.
type Input struct {
	UserID                uuid.UUID
	RecipientUserID       uuid.UUID
	AmountMinor           int64
	Currency              string
	DeviceFingerprint     string
	RecipientWalletFrozen bool
}

// Decision is the scored outcome, ready to attach to a transaction.
type Decision struct {
	ID        uuid.UUID
	Outcome   Outcome
	Rules     []FiredRule
	FlagID    *uuid.UUID
	CreatedAt time.Time
}

// Service scores money movements and writes decisions (and flags / holds).
type Service struct {
	pool *pgxpool.Pool
	cfg  Config
	now  func() time.Time
	log  *slog.Logger
}

// NewService builds the risk engine. Pass DefaultConfig() unless a test
// overrides thresholds. A nil pool is refused at Evaluate time.
func NewService(pool *pgxpool.Pool, cfg Config) *Service {
	return &Service{
		pool: pool,
		cfg:  cfg,
		now:  func() time.Time { return time.Now().UTC() },
		log:  slog.Default(),
	}
}

// WithNow overrides the clock (tests).
func (s *Service) WithNow(now func() time.Time) *Service {
	s.now = now
	return s
}

// WithLog sets the logger.
func (s *Service) WithLog(log *slog.Logger) *Service {
	if log != nil {
		s.log = log
	}
	return s
}

// Evaluate scores the movement and commits a risk_decisions row on its own
// short transaction so a block still leaves a trail when the payment tx rolls
// back. Fact queries use the caller's tx when provided (same snapshot as the
// locks). On a query failure it fail-closes to Hold — money does not move
// freely when the engine cannot see.
func (s *Service) Evaluate(ctx context.Context, factsTx pgx.Tx, in Input) (Decision, error) {
	if s == nil || s.pool == nil {
		return Decision{}, fmt.Errorf("risk: service requires a pool")
	}
	now := s.now()
	factQ := riskdb.New(s.pool)
	if factsTx != nil {
		factQ = riskdb.New(factsTx)
	}

	facts, err := s.loadFacts(ctx, factQ, in, now)
	var outcome Outcome
	var fired []FiredRule
	if err != nil {
		s.log.Error("risk facts failed; holding payment", "user_id", in.UserID, "error", err)
		outcome = Hold
		fired = []FiredRule{{
			Code: RuleEvaluatorError, Version: RuleVersion, Outcome: Hold,
			Detail: "risk facts unavailable",
		}}
	} else {
		outcome, fired = evaluateRules(s.cfg, facts)
	}

	body, err := json.Marshal(fired)
	if err != nil {
		return Decision{}, fmt.Errorf("risk: encode rules: %w", err)
	}
	id := uuid.Must(uuid.NewV7())
	var device *string
	if in.DeviceFingerprint != "" {
		d := in.DeviceFingerprint
		if len(d) > 512 {
			d = d[:512]
		}
		device = &d
	}
	var recipient *uuid.UUID
	if in.RecipientUserID != uuid.Nil {
		recipient = &in.RecipientUserID
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Decision{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := riskdb.New(tx)

	row, err := q.InsertRiskDecision(ctx, riskdb.InsertRiskDecisionParams{
		ID:                id,
		UserID:            in.UserID,
		RecipientUserID:   recipient,
		TransactionID:     nil,
		AmountMinor:       in.AmountMinor,
		Currency:          in.Currency,
		Outcome:           string(outcome),
		RulesFired:        body,
		DeviceFingerprint: device,
		CreatedAt:         now,
	})
	if err != nil {
		return Decision{}, fmt.Errorf("risk: insert decision: %w", err)
	}

	d := Decision{
		ID:        row.ID,
		Outcome:   Outcome(row.Outcome),
		Rules:     fired,
		CreatedAt: row.CreatedAt,
	}

	if outcome == Flag || outcome == Hold {
		flagID := uuid.Must(uuid.NewV7())
		flag, err := q.InsertRiskFlag(ctx, riskdb.InsertRiskFlagParams{
			ID: flagID, UserID: in.UserID, DecisionID: row.ID, CreatedAt: now,
		})
		if err != nil {
			return Decision{}, fmt.Errorf("risk: insert flag: %w", err)
		}
		d.FlagID = &flag.ID
	}
	if err := tx.Commit(ctx); err != nil {
		return Decision{}, err
	}
	metrics.RecordRiskDecision(string(d.Outcome))
	return d, nil
}

// AttachTransaction links the decision to the transaction row.
func (s *Service) AttachTransaction(ctx context.Context, tx pgx.Tx, decisionID, transactionID uuid.UUID) error {
	return riskdb.New(tx).AttachDecisionTransaction(ctx, riskdb.AttachDecisionTransactionParams{
		ID: decisionID, TransactionID: &transactionID,
	})
}

// PlaceHold reserves available balance for a held payment. No journal is posted.
func (s *Service) PlaceHold(
	ctx context.Context,
	tx pgx.Tx,
	walletID, transactionID uuid.UUID,
	amountMinor int64,
	currency string,
) error {
	_, err := riskdb.New(tx).InsertRiskHold(ctx, riskdb.InsertRiskHoldParams{
		ID:            uuid.Must(uuid.NewV7()),
		WalletID:      walletID,
		AmountMinor:   amountMinor,
		Currency:      currency,
		TransactionID: &transactionID,
		CreatedAt:     s.now(),
	})
	if err != nil {
		return fmt.Errorf("risk: place hold: %w", err)
	}
	return nil
}

func (s *Service) loadFacts(ctx context.Context, q *riskdb.Queries, in Input, now time.Time) (Facts, error) {
	f := Facts{
		AmountMinor:           in.AmountMinor,
		RecipientWalletFrozen: in.RecipientWalletFrozen,
		HasDeviceFingerprint:  in.DeviceFingerprint != "",
		Now:                   now,
	}

	n, err := q.CountOutgoingCompleted(ctx, riskdb.CountOutgoingCompletedParams{
		UserID: in.UserID, Since: now.Add(-s.cfg.VelocityWindow), UntilAt: now,
	})
	if err != nil {
		return Facts{}, err
	}
	f.OutgoingInWindow = n

	n, err = q.CountNewRecipients(ctx, riskdb.CountNewRecipientsParams{
		UserID: in.UserID, Since: now.Add(-s.cfg.NewRecipientWindow), UntilAt: now,
	})
	if err != nil {
		return Facts{}, err
	}
	f.NewRecipientsInWindow = n

	median, err := q.MedianOutgoingAmount(ctx, riskdb.MedianOutgoingAmountParams{
		UserID: in.UserID, Since: now.Add(-s.cfg.AmountSpikeWindow), UntilAt: now,
	})
	if err != nil {
		return Facts{}, err
	}
	f.MedianOutgoingMinor = median

	if in.DeviceFingerprint != "" {
		seen, err := q.DeviceFirstSeenAt(ctx, riskdb.DeviceFirstSeenAtParams{
			UserID: in.UserID, Device: in.DeviceFingerprint,
		})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			// never seen — DeviceFirstSeen stays nil
		case err != nil:
			return Facts{}, err
		default:
			f.DeviceFirstSeen = &seen
		}
	}

	inbound, err := q.RecentInboundTotal(ctx, riskdb.RecentInboundTotalParams{
		UserID: in.UserID, Since: now.Add(-s.cfg.RapidInOutWindow), UntilAt: now,
	})
	if err != nil {
		return Facts{}, err
	}
	f.RecentInboundMinor = inbound
	return f, nil
}
