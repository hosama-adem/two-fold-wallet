package merchant

import (
	"bytes"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func testSecret(fill byte) []byte {
	return bytes.Repeat([]byte{fill}, secretBytes)
}

func mustSign(t *testing.T, secret []byte, p Payload) string {
	t.Helper()
	raw, err := Sign(secret, p)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestSignParseVerifyRoundTrip(t *testing.T) {
	secret := testSecret(7)
	id := uuid.MustParse("018f7b2c-1a2b-7c3d-8e4f-5a6b7c8d9e0f")
	for _, amount := range []int64{0, 1, 30_000} {
		p := Payload{MerchantID: id, AmountMinor: amount, Currency: "ETB"}
		raw := mustSign(t, secret, p)
		if !strings.HasPrefix(raw, "twofold://pay?m="+id.String()) {
			t.Fatalf("payload=%q", raw)
		}
		if (amount == 0) == strings.Contains(raw, "&a=") {
			t.Fatalf("amount %d rendered as %q", amount, raw)
		}
		got, sig, err := Parse(raw)
		if err != nil {
			t.Fatalf("parse %q: %v", raw, err)
		}
		if got != p {
			t.Fatalf("got %+v want %+v", got, p)
		}
		if !Verify(secret, got, sig) {
			t.Fatalf("verify failed for %q", raw)
		}
	}
}

func TestTamperedPayloadIsRejected(t *testing.T) {
	secret := testSecret(7)
	id := uuid.MustParse("018f7b2c-1a2b-7c3d-8e4f-5a6b7c8d9e0f")
	other := uuid.MustParse("018f7b2c-1a2b-7c3d-8e4f-000000000001")
	fixed := mustSign(t, secret, Payload{MerchantID: id, AmountMinor: 30_000, Currency: "ETB"})

	cases := map[string]string{
		"lower amount":      strings.Replace(fixed, "a=30000", "a=100", 1),
		"higher amount":     strings.Replace(fixed, "a=30000", "a=3000000", 1),
		"amount dropped":    strings.Replace(fixed, "&a=30000", "", 1),
		"other merchant":    strings.Replace(fixed, id.String(), other.String(), 1),
		"sig from open QR":  swapSig(fixed, mustSign(t, secret, Payload{MerchantID: id, Currency: "ETB"})),
		"sig from other id": swapSig(fixed, mustSign(t, secret, Payload{MerchantID: other, AmountMinor: 30_000, Currency: "ETB"})),
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			p, sig, err := Parse(raw)
			if err != nil {
				return // refused at parse, also fine
			}
			if Verify(secret, p, sig) {
				t.Fatalf("tampered payload verified: %q", raw)
			}
		})
	}

	t.Run("signed with another secret", func(t *testing.T) {
		p, sig, err := Parse(fixed)
		if err != nil {
			t.Fatal(err)
		}
		if Verify(testSecret(8), p, sig) {
			t.Fatal("verified with the wrong secret")
		}
	})

	t.Run("flipped signature bit", func(t *testing.T) {
		p, sig, err := Parse(fixed)
		if err != nil {
			t.Fatal(err)
		}
		sig[0] ^= 0x01
		if Verify(secret, p, sig) {
			t.Fatal("verified a flipped signature")
		}
	})
}

func TestParseIsStrict(t *testing.T) {
	secret := testSecret(7)
	id := uuid.MustParse("018f7b2c-1a2b-7c3d-8e4f-5a6b7c8d9e0f")
	good := mustSign(t, secret, Payload{MerchantID: id, AmountMinor: 500, Currency: "ETB"})
	sig := good[strings.Index(good, "&sig=")+5:]

	bad := map[string]string{
		"empty":            "",
		"other scheme":     strings.Replace(good, "twofold://", "https://", 1),
		"other host":       strings.Replace(good, "://pay?", "://send?", 1),
		"path":             strings.Replace(good, "://pay?", "://pay/x?", 1),
		"fragment":         good + "#x",
		"repeated amount":  strings.Replace(good, "&c=", "&a=1&c=", 1),
		"unknown key":      good + "&n=1",
		"leading zero":     strings.Replace(good, "a=500", "a=0500", 1),
		"zero amount":      strings.Replace(good, "a=500", "a=0", 1),
		"signed amount":    strings.Replace(good, "a=500", "a=+500", 1),
		"decimal amount":   strings.Replace(good, "a=500", "a=5.00", 1),
		"other currency":   strings.Replace(good, "c=ETB", "c=USD", 1),
		"no currency":      strings.Replace(good, "&c=ETB", "", 1),
		"upper-case id":    strings.Replace(good, id.String(), strings.ToUpper(id.String()), 1),
		"nil merchant":     strings.Replace(good, id.String(), uuid.Nil.String(), 1),
		"padded signature": good + "=",
		"short signature":  strings.Replace(good, sig, sig[:20], 1),
		"no signature":     strings.Replace(good, "&sig="+sig, "", 1),
		"too long":         good + "&" + strings.Repeat("x", maxPayloadLen),
	}
	for name, raw := range bad {
		t.Run(name, func(t *testing.T) {
			if _, _, err := Parse(raw); err == nil {
				t.Fatalf("parsed %q", raw)
			}
		})
	}
}

func TestSignRefusesBadInput(t *testing.T) {
	id := uuid.New()
	if _, err := Sign(testSecret(1)[:16], Payload{MerchantID: id, Currency: "ETB"}); err == nil {
		t.Fatal("short secret accepted")
	}
	if _, err := Sign(testSecret(1), Payload{MerchantID: id, Currency: "USD"}); err == nil {
		t.Fatal("USD accepted")
	}
	if _, err := Sign(testSecret(1), Payload{MerchantID: id, AmountMinor: -1, Currency: "ETB"}); err == nil {
		t.Fatal("negative amount accepted")
	}
}

func TestNewSecretIsRandom(t *testing.T) {
	a, err := NewSecret()
	if err != nil {
		t.Fatal(err)
	}
	b, err := NewSecret()
	if err != nil {
		t.Fatal(err)
	}
	if len(a) != secretBytes || bytes.Equal(a, b) {
		t.Fatalf("secrets len=%d equal=%v", len(a), bytes.Equal(a, b))
	}
}

func swapSig(payload, donor string) string {
	i := strings.Index(payload, "&sig=")
	j := strings.Index(donor, "&sig=")
	return payload[:i] + donor[j:]
}
