package security_test

import (
	"context"
	"testing"

	"github.com/hosama-adem/twofold/backend/internal/platform/openapi"
	"github.com/hosama-adem/twofold/backend/internal/security"
)

func TestCustomerIDRoutesMatchOpenAPI(t *testing.T) {
	doc, err := openapi.Load(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	routes := security.CustomerIDRoutes(doc)
	want := map[string]struct{}{
		"DELETE /v1/me/sessions/{id}":         {},
		"GET /v1/transactions/{reference}":    {},
		"POST /v1/requests/{id}/pay":          {},
		"POST /v1/requests/{id}/decline":      {},
		"POST /v1/requests/{id}/cancel":       {},
		"GET /v1/topups/{id}":                 {},
		"DELETE /v1/payout-destinations/{id}": {},
		"GET /v1/withdrawals/{id}":            {},
		"POST /v1/notifications/{id}/read":    {},
	}
	if len(routes) != len(want) {
		t.Fatalf("got %d ID routes want %d: %#v", len(routes), len(want), routes)
	}
	for _, r := range routes {
		if _, ok := want[r.String()]; !ok {
			t.Fatalf("unexpected ID route %s", r.String())
		}
	}
}

func TestRequireBOLACoverageFailsWhenCaseMissing(t *testing.T) {
	doc, err := openapi.Load(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	covered := map[string]struct{}{}
	for _, r := range security.CustomerIDRoutes(doc) {
		covered[r.String()] = struct{}{}
	}
	delete(covered, "GET /v1/topups/{id}")
	if err := security.RequireBOLACoverage(doc, covered); err == nil {
		t.Fatal("expected error when a case is missing")
	}
}
