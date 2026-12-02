package merchant

import (
	"crypto/rand"
	"fmt"
	"strings"
)

// codeAlphabet is Crockford base32 without I, L, O, U, the same set as receipt
// references, so a code read aloud or typed from a sticker survives.
const (
	codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	codeLen      = 8
)

// NewCode returns a stored merchant code like 7K2M9QXA (shown as 7K2M-9QXA).
func NewCode() (string, error) {
	var buf [codeLen]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("merchant: code entropy: %w", err)
	}
	out := make([]byte, codeLen)
	for i, b := range buf {
		out[i] = codeAlphabet[int(b)%len(codeAlphabet)]
	}
	return string(out), nil
}

// FormatCode is the display form with a dash in the middle.
func FormatCode(code string) string {
	if len(code) != codeLen {
		return code
	}
	return code[:4] + "-" + code[4:]
}

// NormalizeCode turns what a customer typed into the stored form. Case,
// spaces, and dashes do not matter, and the letters Crockford reads as digits
// (O → 0, I and L → 1) are folded so a misread sticker still works.
func NormalizeCode(raw string) (string, bool) {
	var b strings.Builder
	for _, r := range strings.ToUpper(raw) {
		switch r {
		case ' ', '-', '\t':
			continue
		case 'O':
			r = '0'
		case 'I', 'L':
			r = '1'
		}
		if !strings.ContainsRune(codeAlphabet, r) {
			return "", false
		}
		b.WriteRune(r)
	}
	code := b.String()
	if len(code) != codeLen {
		return "", false
	}
	return code, true
}
