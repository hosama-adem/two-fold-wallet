package admin

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" //nolint:gosec // RFC 6238 authenticator apps expect HMAC-SHA1.
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	totpPeriod     = 30 * time.Second
	totpDigits     = 6
	totpSecretSize = 20
	// totpSkew accepts the previous and next step for phone clock drift.
	totpSkew = 1
	// TOTPIssuer is the label authenticator apps show above the code.
	TOTPIssuer = "Twofold Admin"
)

var totpEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

// NewTOTPSecret returns 20 random bytes (160 bits, the RFC 4226 recommendation).
func NewTOTPSecret() ([]byte, error) {
	secret := make([]byte, totpSecretSize)
	if _, err := rand.Read(secret); err != nil {
		return nil, fmt.Errorf("totp secret: %w", err)
	}
	return secret, nil
}

// EncodeTOTPSecret is the base32 form people type into an authenticator app.
func EncodeTOTPSecret(secret []byte) string {
	return totpEncoding.EncodeToString(secret)
}

// TOTPURI is the otpauth:// URI a QR code carries.
func TOTPURI(secret []byte, account string) string {
	label := url.PathEscape(TOTPIssuer + ":" + account)
	q := url.Values{}
	q.Set("secret", EncodeTOTPSecret(secret))
	q.Set("issuer", TOTPIssuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", fmt.Sprint(totpDigits))
	q.Set("period", fmt.Sprint(int(totpPeriod/time.Second)))
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// TOTPStep is the 30-second counter for t.
func TOTPStep(t time.Time) int64 {
	return t.Unix() / int64(totpPeriod/time.Second)
}

// TOTPCode is the RFC 6238 code for one step.
func TOTPCode(secret []byte, step int64) string {
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(step))
	mac := hmac.New(sha1.New, secret)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	bin := binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff
	return fmt.Sprintf("%0*d", totpDigits, bin%1_000_000)
}

// MatchTOTP finds the step within the skew window whose code equals code.
// Every candidate is compared, in constant time, so timing does not reveal
// which window matched.
func MatchTOTP(secret []byte, code string, now time.Time) (int64, bool) {
	code = strings.TrimSpace(code)
	if len(code) != totpDigits {
		return 0, false
	}
	for _, r := range code {
		if r < '0' || r > '9' {
			return 0, false
		}
	}
	current := TOTPStep(now)
	var matched int64
	found := 0
	for delta := int64(-totpSkew); delta <= totpSkew; delta++ {
		step := current + delta
		eq := subtle.ConstantTimeCompare([]byte(TOTPCode(secret, step)), []byte(code))
		if eq == 1 && found == 0 {
			matched = step
		}
		found |= eq
	}
	return matched, found == 1
}
