package merchant

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/ledger"
)

// QR payload (FR-MER-2):
//
//	twofold://pay?m=<merchant_id>&a=<amount_minor?>&c=ETB&sig=<hmac>
//
// sig is base64url(HMAC-SHA256(merchant.qr_secret, canonical)). The canonical
// form names every field, including an empty amount, so moving a value from
// one field to another or dropping a fixed amount breaks the signature.
const (
	payloadScheme  = "twofold"
	payloadHost    = "pay"
	canonicalTag   = "twofold-qr/v1"
	secretBytes    = 32
	maxPayloadLen  = 512
	signatureBytes = sha256.Size
)

// ErrInvalidPayload covers every way a scanned or pasted payload can be wrong.
// Callers answer with one problem so a forger learns nothing about which part
// failed.
var ErrInvalidPayload = errors.New("merchant: invalid QR payload")

// Payload is what a QR code carries. AmountMinor 0 means the customer types
// the amount (a static shop QR); a positive value is a fixed-amount code.
type Payload struct {
	MerchantID  uuid.UUID
	AmountMinor int64
	Currency    string
}

// NewSecret returns a fresh per-merchant signing key.
func NewSecret() ([]byte, error) {
	b := make([]byte, secretBytes)
	if _, err := rand.Read(b); err != nil {
		return nil, fmt.Errorf("merchant: qr secret: %w", err)
	}
	return b, nil
}

// Sign renders p as a payload string signed with secret.
func Sign(secret []byte, p Payload) (string, error) {
	if err := p.validate(); err != nil {
		return "", err
	}
	if len(secret) != secretBytes {
		return "", fmt.Errorf("merchant: qr secret must be %d bytes", secretBytes)
	}
	sig := base64.RawURLEncoding.EncodeToString(mac(secret, p))

	var b strings.Builder
	b.WriteString(payloadScheme + "://" + payloadHost + "?m=")
	b.WriteString(p.MerchantID.String())
	if p.AmountMinor > 0 {
		b.WriteString("&a=")
		b.WriteString(strconv.FormatInt(p.AmountMinor, 10))
	}
	b.WriteString("&c=")
	b.WriteString(p.Currency)
	b.WriteString("&sig=")
	b.WriteString(sig)
	return b.String(), nil
}

// Parse reads a payload string without trusting it. The returned signature
// must still pass Verify against the merchant's secret.
//
// Parsing is strict on purpose: unknown or repeated keys, leading zeros, signs,
// and padding are refused rather than normalised, so there is exactly one
// spelling of a valid code.
func Parse(raw string) (Payload, []byte, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > maxPayloadLen {
		return Payload{}, nil, ErrInvalidPayload
	}
	u, err := url.Parse(raw)
	if err != nil {
		return Payload{}, nil, ErrInvalidPayload
	}
	if u.Scheme != payloadScheme || u.Host != payloadHost || (u.Path != "" && u.Path != "/") ||
		u.User != nil || u.Fragment != "" || u.Opaque != "" {
		return Payload{}, nil, ErrInvalidPayload
	}
	values, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return Payload{}, nil, ErrInvalidPayload
	}
	for key, vs := range values {
		switch key {
		case "m", "a", "c", "sig":
		default:
			return Payload{}, nil, ErrInvalidPayload
		}
		if len(vs) != 1 {
			return Payload{}, nil, ErrInvalidPayload
		}
	}

	id, err := uuid.Parse(values.Get("m"))
	if err != nil || id == uuid.Nil || id.String() != values.Get("m") {
		return Payload{}, nil, ErrInvalidPayload
	}
	p := Payload{MerchantID: id, Currency: values.Get("c")}
	if _, ok := values["a"]; ok {
		amount, err := parseAmount(values.Get("a"))
		if err != nil {
			return Payload{}, nil, ErrInvalidPayload
		}
		p.AmountMinor = amount
	}
	if err := p.validate(); err != nil {
		return Payload{}, nil, ErrInvalidPayload
	}

	sig, err := base64.RawURLEncoding.DecodeString(values.Get("sig"))
	if err != nil || len(sig) != signatureBytes {
		return Payload{}, nil, ErrInvalidPayload
	}
	return p, sig, nil
}

// Verify reports whether sig is secret's signature over p, in constant time.
func Verify(secret []byte, p Payload, sig []byte) bool {
	if len(secret) != secretBytes || len(sig) != signatureBytes {
		return false
	}
	return hmac.Equal(mac(secret, p), sig)
}

func mac(secret []byte, p Payload) []byte {
	h := hmac.New(sha256.New, secret)
	h.Write([]byte(canonical(p)))
	return h.Sum(nil)
}

func canonical(p Payload) string {
	amount := ""
	if p.AmountMinor > 0 {
		amount = strconv.FormatInt(p.AmountMinor, 10)
	}
	return canonicalTag + "\nm=" + p.MerchantID.String() + "\na=" + amount + "\nc=" + p.Currency
}

func (p Payload) validate() error {
	if p.MerchantID == uuid.Nil {
		return ErrInvalidPayload
	}
	if p.Currency != ledger.CurrencyETB {
		return ErrInvalidPayload
	}
	if p.AmountMinor < 0 || p.AmountMinor > ledger.MaxAmountMinor {
		return ErrInvalidPayload
	}
	return nil
}

func parseAmount(s string) (int64, error) {
	if s == "" || len(s) > 16 || s[0] == '0' {
		return 0, ErrInvalidPayload
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, ErrInvalidPayload
		}
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 || n > ledger.MaxAmountMinor {
		return 0, ErrInvalidPayload
	}
	return n, nil
}
