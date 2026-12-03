package merchant

import (
	"regexp"
	"testing"
)

var storedCode = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{8}$`)

func TestNewCodeMatchesTheColumnCheck(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		code, err := NewCode()
		if err != nil {
			t.Fatal(err)
		}
		if !storedCode.MatchString(code) {
			t.Fatalf("code %q fails merchants_code_format", code)
		}
		seen[code] = true
	}
	if len(seen) < 195 {
		t.Fatalf("only %d distinct codes in 200", len(seen))
	}
}

func TestNormalizeCode(t *testing.T) {
	ok := map[string]string{
		"7K2M9QXA":             "7K2M9QXA",
		"7k2m-9qxa":            "7K2M9QXA",
		" 7K2M 9QXA ":          "7K2M9QXA",
		"7K2M-9QXO":            "7K2M9QX0",
		"IL2M-9QXA":            "112M9QXA",
		FormatCode("ABCD1234"): "ABCD1234",
	}
	for in, want := range ok {
		got, valid := NormalizeCode(in)
		if !valid || got != want {
			t.Fatalf("NormalizeCode(%q) = %q, %v; want %q", in, got, valid, want)
		}
	}
	for _, in := range []string{"", "7K2M9QX", "7K2M9QXAB", "7K2M-9QXU", "7K2M_9QXA", "ኢትዮጵያ"} {
		if got, valid := NormalizeCode(in); valid {
			t.Fatalf("NormalizeCode(%q) accepted as %q", in, got)
		}
	}
}

func TestFormatCode(t *testing.T) {
	if got := FormatCode("7K2M9QXA"); got != "7K2M-9QXA" {
		t.Fatalf("FormatCode = %q", got)
	}
}
