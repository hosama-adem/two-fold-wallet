package admin

import (
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestParseSearch(t *testing.T) {
	id := uuid.New()
	tests := []struct {
		name    string
		in      string
		term    string
		digits  string
		wantID  bool
		wantErr bool
	}{
		{name: "empty lists newest", in: "   "},
		{name: "name", in: " Abebe ", term: "Abebe"},
		{name: "handle drops the at", in: "@abebe_k", term: `abebe\_k`},
		{name: "local phone becomes 251", in: "0911 22", term: "0911 22", digits: "25191122"},
		{name: "international phone", in: "+251 911-223344", term: "+251 911-223344", digits: "251911223344"},
		{name: "last four digits", in: "3344", term: "3344", digits: "3344"},
		{name: "suffix starting with zero stays literal", in: "018815", term: "018815", digits: "018815"},
		{name: "two digits are a name search only", in: "44", term: "44"},
		{name: "letters are not a phone", in: "09ab", term: "09ab"},
		{name: "wildcards are literal", in: "100%", term: `100\%`, digits: ""},
		{name: "customer id", in: id.String(), term: id.String(), wantID: true},
		{name: "one character is too short", in: "a", wantErr: true},
		{name: "too long", in: strings.Repeat("x", 65), wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := parseSearch(tt.in)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("parseSearch(%q) accepted", tt.in)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got.term != tt.term || got.digits != tt.digits || (got.id != nil) != tt.wantID {
				t.Fatalf("parseSearch(%q) = %+v", tt.in, got)
			}
			if tt.wantID && *got.id != id {
				t.Fatalf("id = %v", got.id)
			}
		})
	}
}

func TestValidReason(t *testing.T) {
	if got, err := validReason("  Court order 12/2026  "); err != nil || got != "Court order 12/2026" {
		t.Fatalf("validReason trimmed = %q, %v", got, err)
	}
	for _, bad := range []string{"", "  ", "ok", strings.Repeat("r", 201)} {
		if _, err := validReason(bad); err == nil {
			t.Errorf("validReason(%q) accepted", bad)
		}
	}
	if _, err := validReason(strings.Repeat("ሀ", 200)); err != nil {
		t.Errorf("200 Ge'ez characters refused: %v", err)
	}
}
