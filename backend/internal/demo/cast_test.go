package demo_test

import (
	"regexp"
	"testing"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/demo"
)

func TestHistoryStaysInCreditForAMonth(t *testing.T) {
	ms := demo.History()
	if len(ms) < 40 {
		t.Fatalf("movements = %d, want a month of activity", len(ms))
	}
	if ms[0].Day != 0 || ms[len(ms)-1].Day < 29 {
		t.Fatalf("span days %d..%d", ms[0].Day, ms[len(ms)-1].Day)
	}
	seen := map[int]struct{}{}
	for _, m := range ms {
		if _, ok := seen[m.Key]; ok {
			t.Fatalf("duplicate key %d", m.Key)
		}
		seen[m.Key] = struct{}{}
		if m.AmountMinor <= 0 {
			t.Fatalf("amount %d", m.AmountMinor)
		}
		key, err := demo.MovementKey(m.Key)
		if err != nil {
			t.Fatal(err)
		}
		if !regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$`).MatchString(key) {
			t.Fatalf("key %s", key)
		}
		ref, err := demo.Receipt(m.Key)
		if err != nil {
			t.Fatal(err)
		}
		if len(ref) != 12 || ref[:3] != "TF-" || ref[7] != '-' {
			t.Fatalf("receipt %s", ref)
		}
	}
	bal, err := demo.Balances(ms)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range demo.Cast() {
		if bal[p.Phone] <= 0 {
			t.Fatalf("%s ended at %d", p.Handle, bal[p.Phone])
		}
	}

	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	oldest := demo.When(ms[0].Day, ms[0].Key, now)
	newest := demo.When(ms[len(ms)-1].Day, ms[len(ms)-1].Key, now)
	if newest.Sub(oldest) < 28*24*time.Hour {
		t.Fatalf("window %s to %s", oldest, newest)
	}
	if !newest.Before(now) {
		t.Fatalf("newest %s is not before %s", newest, now)
	}
}

func TestShopsUsePayableCodes(t *testing.T) {
	code := regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{8}$`)
	owners := map[string]struct{}{}
	for _, p := range demo.Cast() {
		owners[p.Phone] = struct{}{}
		if p.Tier < 1 {
			t.Fatalf("%s tier %d", p.Handle, p.Tier)
		}
	}
	if len(demo.Shops()) != 2 {
		t.Fatalf("shops = %d", len(demo.Shops()))
	}
	for _, s := range demo.Shops() {
		if !code.MatchString(s.Code) {
			t.Fatalf("code %s", s.Code)
		}
		if _, ok := owners[s.OwnerPhone]; !ok {
			t.Fatalf("owner %s", s.OwnerPhone)
		}
	}
}

func TestPublishedCredentialsAreUsable(t *testing.T) {
	if err := auth.ValidatePIN(demo.PIN); err != nil {
		t.Fatal(err)
	}
	if len(demo.Password) < 10 {
		t.Fatalf("password length %d", len(demo.Password))
	}
	if demo.PublishedOTP != "424242" || demo.Banner != "Simulated money. Twofold is a portfolio project." {
		t.Fatalf("otp %q banner %q", demo.PublishedOTP, demo.Banner)
	}
	if demo.WelcomeMinor != 50_000 {
		t.Fatalf("welcome %d", demo.WelcomeMinor)
	}
}
