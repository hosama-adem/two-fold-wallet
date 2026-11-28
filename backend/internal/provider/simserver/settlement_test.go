package simserver_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/provider"
	"github.com/hosama-adem/twofold/backend/internal/provider/simserver"
)

func TestDailySettlementIncludesPaymentsForDay(t *testing.T) {
	fixed := time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)
	srv := simserver.New(simserver.Config{
		Name:       "simulator",
		HMACSecret: "test",
		Now:        func() time.Time { return fixed },
	})
	mux := srv.Handler()

	body := `{"idempotency_key":"k1","amount_minor":1000,"currency":"ETB","phone_e164":"+251911000000","reference":"TU-1"}`
	req := httptest.NewRequest(http.MethodPost, "/v1/collections", strings.NewReader(body))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create=%d body=%s", rec.Code, rec.Body.String())
	}
	var created provider.CollectionRef
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}

	req = httptest.NewRequest(http.MethodGet, "/v1/settlement/daily?date=2026-11-27", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("settlement=%d body=%s", rec.Code, rec.Body.String())
	}
	var report simserver.DailySettlementResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &report); err != nil {
		t.Fatal(err)
	}
	if report.Provider != "simulator" || report.Date != "2026-11-27" {
		t.Fatalf("report=%+v", report)
	}
	found := false
	for _, line := range report.Lines {
		if line.ProviderRef == created.ProviderRef {
			found = true
			if line.Direction != "collection" || line.AmountMinor != 1000 {
				t.Fatalf("line=%+v", line)
			}
		}
	}
	if !found {
		t.Fatalf("expected ref %s in %#v", created.ProviderRef, report.Lines)
	}
}
