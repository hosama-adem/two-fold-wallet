package metrics

import (
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/prometheus/client_golang/prometheus"
	"go.opentelemetry.io/otel/trace"
)

// HTTP records RED metrics for product routes.
//
// The route label is the Gin template (/v1/wallets/:id), never the raw URL,
// so a scan of random paths cannot blow up cardinality. Unmatched routes
// share the label "unmatched". /health, /ready, and /metrics are skipped.
// A sampled span attaches its trace id as an exemplar so Grafana can open Tempo.
func HTTP() gin.HandlerFunc {
	return func(c *gin.Context) {
		if skipPath(c.Request.URL.Path) {
			c.Next()
			return
		}
		start := time.Now()
		c.Next()

		route := c.FullPath()
		if route == "" {
			route = "unmatched"
		}
		method := c.Request.Method
		status := strconv.Itoa(c.Writer.Status())
		httpRequests.WithLabelValues(method, route, status).Inc()

		seconds := time.Since(start).Seconds()
		obs := httpDuration.WithLabelValues(method, route)
		if sc := trace.SpanContextFromContext(c.Request.Context()); sc.IsValid() {
			if eo, ok := obs.(prometheus.ExemplarObserver); ok {
				eo.ObserveWithExemplar(seconds, prometheus.Labels{"trace_id": sc.TraceID().String()})
				return
			}
		}
		obs.Observe(seconds)
	}
}

func skipPath(path string) bool {
	switch path {
	case "/metrics", "/health", "/ready", "/openapi.yaml", "/docs":
		return true
	default:
		return false
	}
}
