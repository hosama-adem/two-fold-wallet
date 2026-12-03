package merchant

import (
	"net/http"

	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/transfer"
)

const (
	CodeInvalidQR           = "invalid_qr"
	CodeQRAmountMismatch    = "qr_amount_mismatch"
	CodeMerchantNotFound    = "merchant_not_found"
	CodeMerchantExists      = "merchant_exists"
	CodeMerchantUnavailable = "merchant_unavailable"
	CodeTierRequired        = "merchant_tier_required"
)

// errInvalidQR is the single answer for a forged, altered, or unknown code.
func errInvalidQR() *httpx.Error {
	return httpx.New(
		http.StatusUnprocessableEntity,
		CodeInvalidQR,
		"Unprocessable Entity",
		"This QR code is not valid. Ask the shop to show it again.",
	)
}

func errQRAmountMismatch() *httpx.Error {
	return httpx.New(
		http.StatusUnprocessableEntity,
		CodeQRAmountMismatch,
		"Unprocessable Entity",
		"This QR code is for a fixed amount. Pay that amount or ask the shop for a new code.",
	)
}

func errMerchantNotFound(detail string) *httpx.Error {
	return httpx.New(http.StatusNotFound, CodeMerchantNotFound, "Not Found", detail)
}

func errMerchantExists() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeMerchantExists, "Conflict", "You already have a merchant profile.")
}

func errMerchantUnavailable() *httpx.Error {
	return httpx.New(
		http.StatusUnprocessableEntity,
		CodeMerchantUnavailable,
		"Unprocessable Entity",
		"This shop is not taking payments right now. Nothing moved.",
	)
}

func errTierRequired() *httpx.Error {
	return httpx.New(
		http.StatusForbidden,
		CodeTierRequired,
		"Forbidden",
		"A merchant profile needs KYC tier 2. Upgrade with your business details first.",
	)
}

func errSelfPay() *httpx.Error {
	return httpx.New(
		http.StatusUnprocessableEntity,
		transfer.CodeSelfTransfer,
		"Unprocessable Entity",
		"You cannot pay your own shop.",
	)
}
