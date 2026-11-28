package integrity

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

const (
	KindDrift      = "drift"
	KindSettlement = "settlement"

	StatusOK       = "ok"
	StatusMismatch = "mismatch"
	StatusError    = "error"

	MismatchBalanceCache   = "balance_cache"
	MismatchGlobalBalance  = "global_imbalance"
	MismatchMissingInBooks = "missing_in_books"
	MismatchMissingInRail  = "missing_in_provider"
	MismatchFieldDiff      = "field_mismatch"
)

// Mismatch is one line stored in integrity_reports.mismatches.
type Mismatch struct {
	Type            string     `json:"type"`
	AccountID       *uuid.UUID `json:"account_id,omitempty"`
	Code            string     `json:"code,omitempty"`
	CachedMinor     *int64     `json:"cached_minor,omitempty"`
	RecomputedMinor *int64     `json:"recomputed_minor,omitempty"`
	DebitsMinor     *int64     `json:"debits_minor,omitempty"`
	CreditsMinor    *int64     `json:"credits_minor,omitempty"`
	ProviderRef     string     `json:"provider_ref,omitempty"`
	Detail          string     `json:"detail,omitempty"`
}

func encodeMismatches(lines []Mismatch) (json.RawMessage, error) {
	if lines == nil {
		lines = []Mismatch{}
	}
	return json.Marshal(lines)
}

func ptrInt64(v int64) *int64 { return &v }

func ptrUUID(id uuid.UUID) *uuid.UUID { return &id }

func dateOnly(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}
