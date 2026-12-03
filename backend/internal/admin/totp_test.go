package admin

import (
	"net/url"
	"strings"
	"testing"
	"time"
)

// RFC 6238 Appendix B, SHA-1 column, last six digits.
func TestTOTPCodeMatchesRFC6238Vectors(t *testing.T) {
	secret := []byte("12345678901234567890")
	cases := []struct {
		unix int64
		want string
	}{
		{59, "287082"},
		{1111111109, "081804"},
		{1111111111, "050471"},
		{1234567890, "005924"},
		{2000000000, "279037"},
		{20000000000, "353130"},
	}
	for _, tc := range cases {
		got := TOTPCode(secret, TOTPStep(time.Unix(tc.unix, 0)))
		if got != tc.want {
			t.Errorf("T=%d: got %s want %s", tc.unix, got, tc.want)
		}
	}
}

func TestMatchTOTPAcceptsOneStepOfDriftOnly(t *testing.T) {
	secret := []byte("12345678901234567890")
	now := time.Unix(1_700_000_015, 0)
	step := TOTPStep(now)

	for _, delta := range []int64{-1, 0, 1} {
		code := TOTPCode(secret, step+delta)
		got, ok := MatchTOTP(secret, code, now)
		if !ok || got != step+delta {
			t.Errorf("delta %d: ok=%v step=%d want %d", delta, ok, got, step+delta)
		}
	}
	for _, delta := range []int64{-2, 2, 10} {
		if _, ok := MatchTOTP(secret, TOTPCode(secret, step+delta), now); ok {
			t.Errorf("delta %d accepted", delta)
		}
	}
}

func TestMatchTOTPRejectsMalformedCodes(t *testing.T) {
	secret := []byte("12345678901234567890")
	now := time.Unix(59, 0)
	for _, code := range []string{"", "28708", "2870822", "28708a", "２８７０８２", "287 082"} {
		if _, ok := MatchTOTP(secret, code, now); ok {
			t.Errorf("%q accepted", code)
		}
	}
	if _, ok := MatchTOTP(secret, " 287082 ", now); !ok {
		t.Error("surrounding spaces should be trimmed")
	}
}

func TestTOTPURIIsWhatAuthenticatorsExpect(t *testing.T) {
	secret := []byte("12345678901234567890")
	raw := TOTPURI(secret, "ops@twofold.et")
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme != "otpauth" || u.Host != "totp" {
		t.Fatalf("uri=%s", raw)
	}
	if !strings.HasSuffix(u.Path, "Twofold Admin:ops@twofold.et") {
		t.Fatalf("label=%q", u.Path)
	}
	q := u.Query()
	if q.Get("secret") != "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" || q.Get("issuer") != TOTPIssuer ||
		q.Get("digits") != "6" || q.Get("period") != "30" || q.Get("algorithm") != "SHA1" {
		t.Fatalf("query=%v", q)
	}
}

func TestNewTOTPSecretIs160BitsAndRandom(t *testing.T) {
	a, err := NewTOTPSecret()
	if err != nil {
		t.Fatal(err)
	}
	b, _ := NewTOTPSecret()
	if len(a) != 20 || string(a) == string(b) {
		t.Fatalf("len=%d equal=%v", len(a), string(a) == string(b))
	}
}

func TestSecretBoxIsBoundToTheStaffRow(t *testing.T) {
	box, err := newSecretBox("unit-test-totp-key")
	if err != nil {
		t.Fatal(err)
	}
	sealed, nonce, err := box.seal([]byte("secret"), totpAAD([]byte("staff-a")))
	if err != nil {
		t.Fatal(err)
	}
	if got, err := box.open(sealed, nonce, totpAAD([]byte("staff-a"))); err != nil || string(got) != "secret" {
		t.Fatalf("open: %q %v", got, err)
	}
	if _, err := box.open(sealed, nonce, totpAAD([]byte("staff-b"))); err == nil {
		t.Fatal("ciphertext moved to another staff row still opened")
	}
	other, _ := newSecretBox("another-key")
	if _, err := other.open(sealed, nonce, totpAAD([]byte("staff-a"))); err == nil {
		t.Fatal("opened under a different key")
	}
}
