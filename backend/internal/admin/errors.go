package admin

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// Stable problem codes for the console API.
const (
	CodeInvalidCredentials = "invalid_credentials"
	CodeInvalidTOTP        = "invalid_totp"
	CodeChallengeInvalid   = "challenge_invalid"
	CodeStaffLocked        = "staff_locked"
	CodeTOTPEnrolled       = "totp_already_enrolled"
	CodeForbidden          = "forbidden"
	CodeStaffExists        = "staff_exists"
	CodeKYCDecided         = "kyc_already_decided"
	CodeWalletClosed       = "wallet_closed"
	CodeWalletNotFrozen    = "wallet_not_frozen"
	CodeWalletFrozen       = "wallet_already_frozen"
	CodeCheckUnavailable   = "check_unavailable"
	CodeCheckFailed        = "check_failed"
	CodeSelfApproval       = "self_approval"
	CodeAdjustmentDecided  = "adjustment_already_decided"
	CodeAdjustmentOverdraw = "adjustment_overdraw"
	CodeRiskDecided        = "risk_already_decided"
	CodeRiskSettled        = "risk_already_settled"
)

// ErrAdminExists stops the bootstrap command once an admin is already active.
var ErrAdminExists = errors.New("admin: an active admin already exists")

func invalidCredentials() *httpx.Error {
	return httpx.New(http.StatusUnauthorized, CodeInvalidCredentials, "Unauthorized", "Invalid email or password.")
}

func invalidTOTP() *httpx.Error {
	return httpx.New(http.StatusUnauthorized, CodeInvalidTOTP, "Unauthorized",
		"That code did not match. Codes change every 30 seconds and each one works once.")
}

func challengeInvalid() *httpx.Error {
	return httpx.New(http.StatusUnauthorized, CodeChallengeInvalid, "Unauthorized",
		"This sign-in step has expired. Start again with your email and password.")
}

func staffLocked(until time.Time) *httpx.Error {
	until = until.UTC()
	return httpx.New(http.StatusForbidden, CodeStaffLocked, "Forbidden",
		fmt.Sprintf("Too many failed attempts. Sign-in is locked until %s.", until.Format(time.RFC3339)),
	).WithLockedUntil(until)
}

func totpAlreadyEnrolled() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeTOTPEnrolled, "Conflict",
		"An authenticator is already set up. Sign in with a code from it.")
}

func unauthorized() *httpx.Error {
	return httpx.New(http.StatusUnauthorized, "unauthorized", "Unauthorized", "Sign in to the console to continue.")
}

func forbidden() *httpx.Error {
	return httpx.New(http.StatusForbidden, CodeForbidden, "Forbidden", "Your role does not allow this.")
}

func staffExists() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeStaffExists, "Conflict", "A staff account with that email already exists.")
}

func kycDecided(status string) *httpx.Error {
	return httpx.New(http.StatusConflict, CodeKYCDecided, "Conflict",
		fmt.Sprintf("This application was already %s. Refresh the queue.", status))
}

func walletClosed() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeWalletClosed, "Conflict", "This wallet is closed and cannot be frozen or unfrozen.")
}

func walletNotFrozen() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeWalletNotFrozen, "Conflict", "This wallet is not frozen.")
}

func walletAlreadyFrozen() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeWalletFrozen, "Conflict", "This wallet is already frozen that way.")
}

func checkUnavailable(kind string) *httpx.Error {
	return httpx.New(http.StatusServiceUnavailable, CodeCheckUnavailable, "Service Unavailable",
		fmt.Sprintf("The %s check cannot run from this server. It still runs on the nightly schedule.", kind))
}

func checkFailed() *httpx.Error {
	return httpx.New(http.StatusServiceUnavailable, CodeCheckFailed, "Service Unavailable",
		"The check could not start or write its report. Try again in a minute.")
}

func selfApproval() *httpx.Error {
	return httpx.New(http.StatusForbidden, CodeSelfApproval, "Forbidden",
		"You drafted this adjustment. Someone else has to approve or reject it.")
}

func adjustmentDecided(status string) *httpx.Error {
	return httpx.New(http.StatusConflict, CodeAdjustmentDecided, "Conflict",
		fmt.Sprintf("This adjustment was already %s. Refresh the queue.", status))
}

func riskAlreadyDecided() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeRiskDecided, "Conflict",
		"This flag was already decided. Refresh the queue.")
}

func riskAlreadySettled() *httpx.Error {
	return httpx.New(http.StatusConflict, CodeRiskSettled, "Conflict",
		"This payment was already settled. Refresh the queue.")
}

func adjustmentOverdraw() *httpx.Error {
	return httpx.New(http.StatusUnprocessableEntity, CodeAdjustmentOverdraw, "Unprocessable Entity",
		"Approving this would take a wallet below zero, so nothing was posted. The draft is still pending.")
}
