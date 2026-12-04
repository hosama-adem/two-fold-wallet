package admin

import (
	"context"
	"testing"

	"github.com/hosama-adem/twofold/backend/internal/platform/openapi"
)

func TestRiskListParams(t *testing.T) {
	open, err := riskListParams(RiskFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if open.Status != "open" || open.Newest || open.Outcome != "" {
		t.Fatalf("open=%+v", open)
	}

	cleared, err := riskListParams(RiskFilter{Status: "cleared", Outcome: "hold", Query: "  50%_off  "})
	if err != nil {
		t.Fatal(err)
	}
	if !cleared.Newest || cleared.Outcome != "hold" || cleared.Term != `50\%\_off` {
		t.Fatalf("cleared=%+v", cleared)
	}

	if _, err := riskListParams(RiskFilter{Status: "waiting"}); err == nil {
		t.Fatal("unknown status accepted")
	}
	if _, err := riskListParams(RiskFilter{Outcome: "block"}); err == nil {
		t.Fatal("block is not a queue filter")
	}
}

func TestAdminSpecLoads(t *testing.T) {
	doc, err := openapi.LoadAdmin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := openapi.NewValidator(doc); err != nil {
		t.Fatal(err)
	}
	if doc.Paths.Find("/admin/v1/risk/flags/{id}/release") == nil {
		t.Fatal("missing release route")
	}
}

func TestLikeTermCapsLength(t *testing.T) {
	got := likeTerm(string(make([]rune, 90)))
	if len([]rune(got)) != 80 {
		t.Fatalf("len=%d", len([]rune(got)))
	}
}
