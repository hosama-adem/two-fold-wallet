package metrics

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRecordMoneyMovementAndDrift(t *testing.T) {
	gin.SetMode(gin.TestMode)

	SetLedgerDriftAccounts(-3)
	if LedgerDriftAccountsValue() != 0 {
		t.Fatalf("negative drift stored as %d", LedgerDriftAccountsValue())
	}
	SetLedgerDriftAccounts(4)
	t.Cleanup(func() { SetLedgerDriftAccounts(0) })

	RecordMoneyMovement("p2p", "completed")
	RecordWebhookVerificationFailure("simulator")
	RecordRiskDecision("hold")

	RegisterCollectors(nil)

	body := scrape(t)
	for _, want := range []string{
		`twofold_money_movements_total{kind="p2p",outcome="completed"}`,
		`twofold_webhook_verification_failures_total{provider="simulator"}`,
		`twofold_risk_decisions_total{outcome="hold"}`,
		"twofold_ledger_drift_accounts 4",
		`twofold_job_queue_depth{state="discarded"} 0`,
		"twofold_outbox_lag_seconds 0",
		"twofold_payouts_stuck 0",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("scrape missing %q", want)
		}
	}
}

func TestHTTPMiddlewareUsesRouteTemplate(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(HTTP())
	r.GET("/v1/observability-probe/:id", func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})
	r.GET("/health", func(c *gin.Context) { c.Status(http.StatusOK) })

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/v1/observability-probe/not-a-label", nil)
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d", rec.Code)
	}

	health := httptest.NewRecorder()
	r.ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/health", nil))

	miss := httptest.NewRecorder()
	r.ServeHTTP(miss, httptest.NewRequest(http.MethodGet, "/no-such-route", nil))

	body := scrape(t)
	if !strings.Contains(body, `route="/v1/observability-probe/:id"`) {
		t.Fatalf("route template missing:\n%s", body)
	}
	if strings.Contains(body, "not-a-label") {
		t.Fatal("raw path became a label")
	}
	if strings.Contains(body, `route="/health"`) {
		t.Fatal("healthcheck was recorded")
	}
	if !strings.Contains(body, `route="unmatched"`) {
		t.Fatal("unmatched route was not collapsed")
	}
}

func scrape(t *testing.T) string {
	t.Helper()
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("metrics status = %d", rec.Code)
	}
	return rec.Body.String()
}
