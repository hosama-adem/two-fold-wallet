package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// Audit actions for console decisions. Each row carries the reason and the
// state before and after.
const (
	ActionKYCApproved    = "kyc.approved"
	ActionKYCRejected    = "kyc.rejected"
	ActionWalletFrozen   = "wallet.frozen"
	ActionWalletUnfrozen = "wallet.unfrozen"
)

const (
	kycSubmitted = "submitted"
	kycApproved  = "approved"
	kycRejected  = "rejected"

	walletStatusActive = "active"
	walletStatusFrozen = "frozen"
	walletStatusClosed = "closed"

	freezeNone  = "none"
	freezeDebit = "debit"
	freezeFull  = "full"

	minReasonRunes = 3
	maxReasonRunes = 200
)

// KYCQueue names the two views of KYC applications.
type KYCQueue string

const (
	KYCQueueWaiting KYCQueue = "waiting"
	KYCQueueDecided KYCQueue = "decided"
)

// ReasonInput is the body of a decision that only needs a reason.
type ReasonInput struct {
	Reason string `json:"reason"`
}

// FreezeInput freezes a wallet. Mode debit is send-only (it still
// receives); full stops every movement.
type FreezeInput struct {
	Mode   string `json:"mode"`
	Reason string `json:"reason"`
}

// KYCApplicant is the person behind a KYC application.
type KYCApplicant struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"display_name"`
	Phone       string    `json:"phone"`
}

// TierLimits are the caps a tier unlocks.
type TierLimits struct {
	PerTxnMinor     int64 `json:"per_txn_minor"`
	DailyMinor      int64 `json:"daily_minor"`
	MonthlyMinor    int64 `json:"monthly_minor"`
	MaxBalanceMinor int64 `json:"max_balance_minor"`
	CanWithdraw     bool  `json:"can_withdraw"`
}

// KYCItem is one application in the review queue.
type KYCItem struct {
	ID           uuid.UUID       `json:"id"`
	Applicant    KYCApplicant    `json:"applicant"`
	CurrentTier  int16           `json:"current_tier"`
	TargetTier   int16           `json:"target_tier"`
	TargetLimits TierLimits      `json:"target_limits"`
	Data         json.RawMessage `json:"data"`
	DocumentKeys []string        `json:"document_keys"`
	Status       string          `json:"status"`
	Reason       *string         `json:"reason"`
	ReviewedAt   *time.Time      `json:"reviewed_at"`
	ReviewerName *string         `json:"reviewer_name"`
	CreatedAt    time.Time       `json:"created_at"`
}

// KYCDecision is what an approve or reject did.
type KYCDecision struct {
	SubmissionID uuid.UUID `json:"submission_id"`
	UserID       uuid.UUID `json:"user_id"`
	Status       string    `json:"status"`
	TierBefore   int16     `json:"tier_before"`
	TierAfter    int16     `json:"tier_after"`
	Reason       string    `json:"reason"`
	ReviewedAt   time.Time `json:"reviewed_at"`
	AuditID      uuid.UUID `json:"audit_id"`
}

// WalletFreeze is a wallet's freeze state after a freeze or unfreeze.
type WalletFreeze struct {
	WalletID     uuid.UUID `json:"wallet_id"`
	UserID       uuid.UUID `json:"user_id"`
	Status       string    `json:"status"`
	FreezeMode   string    `json:"freeze_mode"`
	FrozenReason *string   `json:"frozen_reason"`
	UpdatedAt    time.Time `json:"updated_at"`
	AuditID      uuid.UUID `json:"audit_id"`
}

// ListKYC returns the waiting queue (oldest first) or recent decisions
// (newest first).
func (s *Service) ListKYC(ctx context.Context, queue KYCQueue) ([]KYCItem, error) {
	var rows []admindb.ListKYCQueueRow
	switch queue {
	case KYCQueueWaiting, "":
		r, err := s.q.ListKYCQueue(ctx)
		if err != nil {
			return nil, err
		}
		rows = r
	case KYCQueueDecided:
		r, err := s.q.ListKYCDecided(ctx)
		if err != nil {
			return nil, err
		}
		rows = make([]admindb.ListKYCQueueRow, 0, len(r))
		for _, d := range r {
			rows = append(rows, admindb.ListKYCQueueRow(d))
		}
	default:
		return nil, httpx.ValidationFailed("queue must be waiting or decided.")
	}
	out := make([]KYCItem, 0, len(rows))
	for _, r := range rows {
		out = append(out, KYCItem{
			ID:          r.ID,
			Applicant:   KYCApplicant{ID: r.UserID, DisplayName: r.DisplayName, Phone: r.PhoneE164},
			CurrentTier: r.CurrentTier,
			TargetTier:  r.TargetTier,
			TargetLimits: TierLimits{
				PerTxnMinor: r.PerTxnMinor, DailyMinor: r.DailyMinor, MonthlyMinor: r.MonthlyMinor,
				MaxBalanceMinor: r.MaxBalanceMinor, CanWithdraw: r.CanWithdraw,
			},
			Data:         r.Data,
			DocumentKeys: r.DocumentKeys,
			Status:       r.Status,
			Reason:       r.Reason,
			ReviewedAt:   r.ReviewedAt,
			ReviewerName: r.ReviewerName,
			CreatedAt:    r.CreatedAt,
		})
	}
	return out, nil
}

// DecideKYC approves or rejects a waiting application. The customer's tier
// changes only on approval, never downwards, and in the same transaction as
// the decision and its audit row.
func (s *Service) DecideKYC(ctx context.Context, p Principal, id uuid.UUID, approve bool, in ReasonInput, meta Meta) (KYCDecision, error) {
	reason, err := validReason(in.Reason)
	if err != nil {
		return KYCDecision{}, err
	}
	if s.audit == nil {
		return KYCDecision{}, httpx.Internal("Audit log is not configured.")
	}
	auditID, err := uuid.NewV7()
	if err != nil {
		return KYCDecision{}, err
	}

	var out KYCDecision
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		sub, err := q.LockKYCSubmission(ctx, id)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return httpx.NotFound("KYC application not found.")
			}
			return err
		}
		if sub.Status != kycSubmitted {
			return kycDecided(sub.Status)
		}
		before, err := q.LockCustomerTier(ctx, sub.UserID)
		if err != nil {
			return err
		}

		status, action, after := kycRejected, ActionKYCRejected, before
		if approve {
			status, action = kycApproved, ActionKYCApproved
			after = max(before, sub.TargetTier)
		}
		now := s.now()
		if _, err := q.DecideKYCSubmission(ctx, admindb.DecideKYCSubmissionParams{
			ID: id, Status: status, StaffID: &p.StaffID, Now: &now, Reason: &reason,
		}); err != nil {
			return err
		}
		if after != before {
			if err := q.SetCustomerTier(ctx, admindb.SetCustomerTierParams{ID: sub.UserID, KycTier: after, UpdatedAt: now}); err != nil {
				return err
			}
		}
		if err := s.audit.RecordTx(ctx, tx, s.staffEntry(p, meta, audit.Entry{
			ID:         auditID,
			Action:     action,
			TargetType: "kyc_submission",
			TargetID:   &id,
			Summary: map[string]any{
				"user_id":     sub.UserID,
				"target_tier": sub.TargetTier,
				"reason":      reason,
				"before":      map[string]any{"status": kycSubmitted, "kyc_tier": before},
				"after":       map[string]any{"status": status, "kyc_tier": after},
			},
		})); err != nil {
			return err
		}
		out = KYCDecision{
			SubmissionID: id, UserID: sub.UserID, Status: status, TierBefore: before, TierAfter: after,
			Reason: reason, ReviewedAt: now, AuditID: auditID,
		}
		return nil
	})
	return out, err
}

// FreezeWallet freezes a wallet, or switches a frozen wallet between
// send-only and full.
func (s *Service) FreezeWallet(ctx context.Context, p Principal, id uuid.UUID, in FreezeInput, meta Meta) (WalletFreeze, error) {
	mode := strings.TrimSpace(in.Mode)
	if mode != freezeDebit && mode != freezeFull {
		return WalletFreeze{}, httpx.ValidationFailed("mode must be debit (send-only) or full.")
	}
	reason, err := validReason(in.Reason)
	if err != nil {
		return WalletFreeze{}, err
	}
	return s.setFreeze(ctx, p, id, meta, ActionWalletFrozen, reason, func(w admindb.Wallet) (string, string, *string, error) {
		if w.Status == walletStatusClosed {
			return "", "", nil, walletClosed()
		}
		if w.Status == walletStatusFrozen && w.FreezeMode == mode {
			return "", "", nil, walletAlreadyFrozen()
		}
		return walletStatusFrozen, mode, &reason, nil
	})
}

// UnfreezeWallet lets a frozen wallet move money again.
func (s *Service) UnfreezeWallet(ctx context.Context, p Principal, id uuid.UUID, in ReasonInput, meta Meta) (WalletFreeze, error) {
	reason, err := validReason(in.Reason)
	if err != nil {
		return WalletFreeze{}, err
	}
	return s.setFreeze(ctx, p, id, meta, ActionWalletUnfrozen, reason, func(w admindb.Wallet) (string, string, *string, error) {
		if w.Status == walletStatusClosed {
			return "", "", nil, walletClosed()
		}
		if w.Status != walletStatusFrozen {
			return "", "", nil, walletNotFrozen()
		}
		return walletStatusActive, freezeNone, nil, nil
	})
}

// setFreeze locks the wallet, asks next for the new state, writes it, and
// audits before and after in one transaction. Money paths check freeze_mode
// in their own posting transaction, so they see either state, never half.
func (s *Service) setFreeze(
	ctx context.Context, p Principal, id uuid.UUID, meta Meta, action, reason string,
	next func(admindb.Wallet) (status, mode string, frozenReason *string, err error),
) (WalletFreeze, error) {
	if s.audit == nil {
		return WalletFreeze{}, httpx.Internal("Audit log is not configured.")
	}
	auditID, err := uuid.NewV7()
	if err != nil {
		return WalletFreeze{}, err
	}

	var out WalletFreeze
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		w, err := q.LockWallet(ctx, id)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return httpx.NotFound("Wallet not found.")
			}
			return err
		}
		status, mode, frozenReason, err := next(w)
		if err != nil {
			return err
		}
		updated, err := q.SetWalletFreeze(ctx, admindb.SetWalletFreezeParams{
			ID: id, Status: status, FreezeMode: mode, FrozenReason: frozenReason, UpdatedAt: s.now(),
		})
		if err != nil {
			return err
		}
		if err := s.audit.RecordTx(ctx, tx, s.staffEntry(p, meta, audit.Entry{
			ID:         auditID,
			Action:     action,
			TargetType: "wallet",
			TargetID:   &id,
			Summary: map[string]any{
				"user_id": w.UserID,
				"reason":  reason,
				"before":  freezeState(w.Status, w.FreezeMode, w.FrozenReason),
				"after":   freezeState(updated.Status, updated.FreezeMode, updated.FrozenReason),
			},
		})); err != nil {
			return err
		}
		out = WalletFreeze{
			WalletID: id, UserID: w.UserID, Status: updated.Status, FreezeMode: updated.FreezeMode,
			FrozenReason: updated.FrozenReason, UpdatedAt: updated.UpdatedAt, AuditID: auditID,
		}
		return nil
	})
	return out, err
}

func freezeState(status, mode string, reason *string) map[string]any {
	return map[string]any{"status": status, "freeze_mode": mode, "frozen_reason": reason}
}

// staffEntry stamps an audit entry with the acting staff member and request.
func (s *Service) staffEntry(p Principal, meta Meta, e audit.Entry) audit.Entry {
	e.ActorStaffID = &p.StaffID
	e.IP, e.UserAgent, e.RequestID = meta.IP, meta.UserAgent, meta.RequestID
	if e.Summary != nil {
		e.Summary["staff_role"] = string(p.Role)
	}
	return e
}

func validReason(raw string) (string, error) {
	reason := strings.TrimSpace(raw)
	if n := utf8.RuneCountInString(reason); n < minReasonRunes || n > maxReasonRunes {
		return "", httpx.ValidationFailed(fmt.Sprintf("Give a reason of %d to %d characters.", minReasonRunes, maxReasonRunes))
	}
	return reason, nil
}
