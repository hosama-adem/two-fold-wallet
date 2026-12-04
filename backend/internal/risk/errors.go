package risk

import (
	"net/http"

	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

const (
	CodeBlocked = "risk_blocked"
	CodeHeld    = "risk_held"
)

// ErrBlocked is returned when a rule forbids the payment.
func ErrBlocked() *httpx.Error {
	return httpx.New(
		http.StatusForbidden,
		CodeBlocked,
		"Forbidden",
		"This payment cannot be completed right now.",
	)
}

// ErrHeld is unused as an HTTP error — a hold returns the transaction with
// needs_review — but the code is reserved for clients that poll status.
func ErrHeld() *httpx.Error {
	return httpx.New(
		http.StatusAccepted,
		CodeHeld,
		"Accepted",
		"This payment needs a quick review.",
	)
}
