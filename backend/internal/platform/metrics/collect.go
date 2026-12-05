package metrics

import (
	"context"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
)

// RegisterCollectors publishes database gauges on the scrape registry.
//
// Safe to call once per process. A nil pool emits the in-memory drift value
// and zeros, which is what tests and a database-less boot need.
func RegisterCollectors(pool *pgxpool.Pool) {
	collectOnce.Do(func() {
		c := &dbCollector{pool: pool}
		c.descs()
		reg.MustRegister(c)
	})
}

var collectOnce sync.Once

type dbCollector struct {
	pool *pgxpool.Pool

	drift        *prometheus.Desc
	outboxLag    *prometheus.Desc
	outboxCount  *prometheus.Desc
	queueDepth   *prometheus.Desc
	payoutsStuck *prometheus.Desc
}

func (c *dbCollector) Describe(ch chan<- *prometheus.Desc) {
	c.descs()
	ch <- c.drift
	ch <- c.outboxLag
	ch <- c.outboxCount
	ch <- c.queueDepth
	ch <- c.payoutsStuck
}

func (c *dbCollector) descs() {
	if c.drift != nil {
		return
	}
	c.drift = prometheus.NewDesc(LedgerDriftAccounts, "Accounts whose cached balance disagrees with the journal, plus one when debits and credits do not match. Must stay 0.", nil, nil)
	c.outboxLag = prometheus.NewDesc(OutboxLagSeconds, "Age in seconds of the oldest outbox row that has not been dispatched.", nil, nil)
	c.outboxCount = prometheus.NewDesc(OutboxUndispatched, "Outbox rows waiting to be published onto River.", nil, nil)
	c.queueDepth = prometheus.NewDesc(JobQueueDepth, "River jobs by state. discarded is the dead-letter count.", []string{"state"}, nil)
	c.payoutsStuck = prometheus.NewDesc(PayoutsStuck, "Payouts still pending more than one hour after creation.", nil, nil)
}

func (c *dbCollector) Collect(ch chan<- prometheus.Metric) {
	c.descs()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	ch <- prometheus.MustNewConstMetric(c.drift, prometheus.GaugeValue, float64(c.driftAccounts(ctx)))
	lag, waiting := c.outbox(ctx)
	ch <- prometheus.MustNewConstMetric(c.outboxLag, prometheus.GaugeValue, lag)
	ch <- prometheus.MustNewConstMetric(c.outboxCount, prometheus.GaugeValue, waiting)
	for state, n := range c.jobs(ctx) {
		ch <- prometheus.MustNewConstMetric(c.queueDepth, prometheus.GaugeValue, n, state)
	}
	ch <- prometheus.MustNewConstMetric(c.payoutsStuck, prometheus.GaugeValue, c.stuckPayouts(ctx))
}

func (c *dbCollector) driftAccounts(ctx context.Context) int64 {
	if c.pool == nil {
		return LedgerDriftAccountsValue()
	}
	const q = `
SELECT COALESCE((
    SELECT count(*) FILTER (WHERE m->>'type' = 'balance_cache')
         + CASE WHEN bool_or(m->>'type' = 'global_imbalance') THEN 1 ELSE 0 END
    FROM integrity_reports r
    CROSS JOIN LATERAL jsonb_array_elements(r.mismatches) m
    WHERE r.id = (
        SELECT id FROM integrity_reports
        WHERE kind = 'drift'
        ORDER BY finished_at DESC
        LIMIT 1
    )
), 0)`
	var n int64
	if err := c.pool.QueryRow(ctx, q).Scan(&n); err != nil {
		return LedgerDriftAccountsValue()
	}
	if n < 0 {
		n = 0
	}
	SetLedgerDriftAccounts(n)
	return n
}

func (c *dbCollector) outbox(ctx context.Context) (lag, waiting float64) {
	if c.pool == nil {
		return 0, 0
	}
	const q = `
SELECT
    COALESCE(EXTRACT(EPOCH FROM (clock_timestamp() - min(created_at))), 0)::float8,
    count(*)::bigint
FROM outbox_events
WHERE dispatched_at IS NULL`
	var lagSeconds float64
	var rows int64
	// A missing table (worker schema not migrated yet) or a slow query reports
	// zero so the scrape still succeeds. The next scrape retries.
	if err := c.pool.QueryRow(ctx, q).Scan(&lagSeconds, &rows); err != nil {
		return 0, 0
	}
	if lagSeconds < 0 {
		lagSeconds = 0
	}
	if rows < 0 {
		rows = 0
	}
	return lagSeconds, float64(rows)
}

func (c *dbCollector) jobs(ctx context.Context) map[string]float64 {
	counts := map[string]float64{
		"available": 0,
		"running":   0,
		"retryable": 0,
		"scheduled": 0,
		"discarded": 0,
		"pending":   0,
	}
	if c.pool == nil {
		return counts
	}
	rows, err := c.pool.Query(ctx, `SELECT state, count(*) FROM river_job GROUP BY state`)
	if err != nil {
		return counts
	}
	defer rows.Close()
	for rows.Next() {
		var state string
		var n int64
		if err := rows.Scan(&state, &n); err != nil {
			return counts
		}
		counts[jobState(state)] += float64(n)
	}
	return counts
}

func (c *dbCollector) stuckPayouts(ctx context.Context) float64 {
	if c.pool == nil {
		return 0
	}
	const q = `
SELECT count(*)
FROM provider_payments
WHERE direction = 'payout'
  AND status = 'pending'
  AND created_at < clock_timestamp() - interval '1 hour'`
	var n int64
	if err := c.pool.QueryRow(ctx, q).Scan(&n); err != nil {
		return 0
	}
	if n < 0 {
		return 0
	}
	return float64(n)
}

func jobState(state string) string {
	switch state {
	case "available", "cancelled", "completed", "discarded", "pending", "retryable", "running", "scheduled":
		return state
	default:
		return "other"
	}
}
