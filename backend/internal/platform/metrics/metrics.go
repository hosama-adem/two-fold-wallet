// Package metrics is the Prometheus surface for Twofold (PRD §19).
//
// Names are stable. Dashboards, alerts, and runbooks key off them.
// Drift must stay 0. Gauges that read the database are registered from main
// via RegisterCollectors so a scrape answers "is it healthy?" even when the
// process that ran the check is not the one being scraped.
package metrics

import (
	"net/http"
	"strings"
	"sync/atomic"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

const (
	// LedgerDriftAccounts is the drift gauge (PRD §19). Must stay 0.
	LedgerDriftAccounts = "twofold_ledger_drift_accounts"
	// MoneyMovements is transfers and provider movements by kind and outcome.
	MoneyMovements = "twofold_money_movements_total"
	// HTTPRequests is the RED rate/error counter. Latency is HTTPDuration.
	HTTPRequests = "twofold_http_requests_total"
	// HTTPDuration is the RED latency histogram. The 150ms bucket is the NFR line.
	HTTPDuration = "twofold_http_request_duration_seconds"
	// WebhookVerificationFailures counts rejected provider signatures.
	WebhookVerificationFailures = "twofold_webhook_verification_failures_total"
	// RiskDecisions counts engine outcomes (allow, flag, hold, block).
	RiskDecisions = "twofold_risk_decisions_total"
	// OutboxLagSeconds is the age of the oldest undispatched outbox row.
	OutboxLagSeconds = "twofold_outbox_lag_seconds"
	// OutboxUndispatched is how many outbox rows have no dispatched_at.
	OutboxUndispatched = "twofold_outbox_undispatched"
	// JobQueueDepth is River jobs by state. discarded is the dead-letter count.
	JobQueueDepth = "twofold_job_queue_depth"
	// JobDuration is how long a River job's Work call took.
	JobDuration = "twofold_job_duration_seconds"
	// JobFailures counts Work calls that returned an error.
	JobFailures = "twofold_job_failures_total"
	// PayoutsStuck is provider payouts still pending after an hour.
	PayoutsStuck = "twofold_payouts_stuck"
)

var (
	reg = prometheus.NewRegistry()

	ledgerDriftAccounts atomic.Int64

	moneyMovements = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: MoneyMovements,
		Help: "Money movements by transaction kind and outcome.",
	}, []string{"kind", "outcome"})

	httpRequests = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: HTTPRequests,
		Help: "HTTP requests by method, route template, and status. Excludes /health, /ready, and /metrics.",
	}, []string{"method", "route", "status"})

	httpDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    HTTPDuration,
		Help:    "HTTP request latency in seconds. The 0.15 bucket is the p95 NFR.",
		Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1, 2.5, 5},
	}, []string{"method", "route"})

	webhookFailures = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: WebhookVerificationFailures,
		Help: "Provider webhooks rejected by HMAC verification.",
	}, []string{"provider"})

	riskDecisions = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: RiskDecisions,
		Help: "Risk engine decisions by outcome.",
	}, []string{"outcome"})

	jobDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    JobDuration,
		Help:    "River job Work duration in seconds.",
		Buckets: []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60},
	}, []string{"kind"})

	jobFailures = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: JobFailures,
		Help: "River jobs whose Work call returned an error.",
	}, []string{"kind"})
)

func init() {
	reg.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		moneyMovements,
		httpRequests,
		httpDuration,
		webhookFailures,
		riskDecisions,
		jobDuration,
		jobFailures,
	)
}

// Handler serves the Prometheus text format for this process.
func Handler() http.Handler {
	return promhttp.HandlerFor(reg, promhttp.HandlerOpts{EnableOpenMetrics: true})
}

// SetLedgerDriftAccounts records how many accounts failed the cache check.
func SetLedgerDriftAccounts(n int64) {
	if n < 0 {
		n = 0
	}
	ledgerDriftAccounts.Store(n)
}

// LedgerDriftAccountsValue returns the last drift account count in this process.
func LedgerDriftAccountsValue() int64 {
	return ledgerDriftAccounts.Load()
}

// RecordMoneyMovement counts one decided movement.
//
// kind is the transaction kind (p2p, top_up, cash_out, …). outcome is
// completed, held, blocked, failed, refunded, or suspense. Call it when the
// decision is durable. A commit that fails after this line can leave the
// counter one ahead of the books; the drift gauge is the source of truth.
func RecordMoneyMovement(kind, outcome string) {
	moneyMovements.WithLabelValues(label(kind), label(outcome)).Inc()
}

// RecordWebhookVerificationFailure counts one rejected signature.
func RecordWebhookVerificationFailure(provider string) {
	webhookFailures.WithLabelValues(label(provider)).Inc()
}

// RecordRiskDecision counts one engine outcome.
func RecordRiskDecision(outcome string) {
	riskDecisions.WithLabelValues(label(outcome)).Inc()
}

// ObserveJob records one finished River job.
func ObserveJob(kind string, seconds float64, failed bool) {
	kind = label(kind)
	if seconds < 0 {
		seconds = 0
	}
	jobDuration.WithLabelValues(kind).Observe(seconds)
	if failed {
		jobFailures.WithLabelValues(kind).Inc()
	}
}

func label(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "unknown"
	}
	if len(s) > 64 {
		s = s[:64]
	}
	return s
}
