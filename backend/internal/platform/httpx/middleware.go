package httpx

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel/trace"

	"github.com/hosama-adem/twofold/backend/internal/platform/ids"
)

const (
	headerRequestID = "X-Request-ID"

	// DefaultBodyLimit is 1 MiB.
	DefaultBodyLimit int64 = 1 << 20
	// DefaultTimeout is the per-request handler deadline.
	DefaultTimeout = 10 * time.Second
)

// MiddlewareOption configures the standard middleware stack.
type MiddlewareOption func(*middlewareConfig)

type middlewareConfig struct {
	bodyLimit int64
	timeout   time.Duration
	log       *slog.Logger
	userID    func(*gin.Context) (string, bool)
}

// WithBodyLimit overrides the max request body size.
func WithBodyLimit(n int64) MiddlewareOption {
	return func(c *middlewareConfig) { c.bodyLimit = n }
}

// WithTimeout overrides the request timeout.
func WithTimeout(d time.Duration) MiddlewareOption {
	return func(c *middlewareConfig) { c.timeout = d }
}

// WithLogger sets the base logger used by access logs and recover.
func WithLogger(log *slog.Logger) MiddlewareOption {
	return func(c *middlewareConfig) { c.log = log }
}

// WithUserID records the authenticated user on the access line when the
// function returns one. The id is a UUID, never a phone number.
func WithUserID(fn func(*gin.Context) (string, bool)) MiddlewareOption {
	return func(c *middlewareConfig) { c.userID = fn }
}

// Standard returns middleware in the required order:
// security headers → request ID → recover → access log → body limit → timeout.
func Standard(opts ...MiddlewareOption) []gin.HandlerFunc {
	cfg := middlewareConfig{
		bodyLimit: DefaultBodyLimit,
		timeout:   DefaultTimeout,
		log:       slog.Default(),
	}
	for _, opt := range opts {
		opt(&cfg)
	}

	return []gin.HandlerFunc{
		SecurityHeaders(),
		RequestID(),
		Recover(cfg.log),
		AccessLog(cfg.log, cfg.userID),
		MaxBodyBytes(cfg.bodyLimit),
		Timeout(cfg.timeout),
	}
}

// SecurityHeaders sets the API response policy before any handler writes.
// JSON routes get a locked-down CSP and an attachment disposition so a browser
// will not sniff a response into an active document. /docs is the development
// Redoc shell and is the only route allowed to load the Redoc script.
func SecurityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		// Browsers ignore HSTS on plain HTTP. A TLS terminator in front of the
		// API still wants the header on the response it forwards.
		h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		h.Set("Cache-Control", "no-store")
		path := c.Request.URL.Path
		if path == "/docs" {
			h.Set("Content-Security-Policy", docsCSP)
		} else {
			h.Set("Content-Security-Policy", apiCSP)
		}
		if apiPath(path) && h.Get("Content-Disposition") == "" {
			h.Set("Content-Disposition", `attachment; filename="api.json"`)
		}
		c.Next()
	}
}

const (
	apiCSP  = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
	docsCSP = "default-src 'self'; script-src https://cdn.redoc.ly; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
)

func apiPath(path string) bool {
	return strings.HasPrefix(path, "/v1/") ||
		path == "/v1" ||
		strings.HasPrefix(path, "/admin/") ||
		strings.HasPrefix(path, "/webhooks/")
}

// RequestID accepts X-Request-ID or generates one, echoes it, and stores it on the context.
func RequestID() gin.HandlerFunc {
	return func(c *gin.Context) {
		id := c.GetHeader(headerRequestID)
		if id == "" {
			var err error
			id, err = ids.New()
			if err != nil {
				id = "00000000000000000000000000000000"
			}
		}
		setRequestID(c, id)
		c.Writer.Header().Set(headerRequestID, id)
		c.Next()
	}
}

// Recover turns panics into problem+json without leaking a stack trace to the client.
func Recover(log *slog.Logger) gin.HandlerFunc {
	if log == nil {
		log = slog.Default()
	}
	return func(c *gin.Context) {
		defer func() {
			if rec := recover(); rec != nil {
				reqID := RequestIDFromContext(c)
				attrs := []any{
					"panic", rec,
					"request_id", reqID,
					"method", c.Request.Method,
					"path", c.Request.URL.Path,
				}
				if tid := traceID(c.Request.Context()); tid != "" {
					attrs = append(attrs, "trace_id", tid)
				}
				log.Error("panic recovered", attrs...)
				WriteError(c, Internal("An unexpected error occurred."))
			}
		}()
		c.Next()
	}
}

// AccessLog logs method, route template, status, duration, request id, and
// trace id — never bodies. user id is included when WithUserID provided one.
// /metrics is scraped often and is not an access line.
func AccessLog(log *slog.Logger, userID func(*gin.Context) (string, bool)) gin.HandlerFunc {
	if log == nil {
		log = slog.Default()
	}
	return func(c *gin.Context) {
		if c.Request.URL.Path == "/metrics" {
			c.Next()
			return
		}
		start := time.Now()
		reqID := RequestIDFromContext(c)
		reqLog := log.With("request_id", reqID)
		if tid := traceID(c.Request.Context()); tid != "" {
			c.Writer.Header().Set("X-Trace-ID", tid)
			reqLog = reqLog.With("trace_id", tid)
		}
		setLogger(c, reqLog)

		c.Next()

		path := c.FullPath()
		if path == "" {
			path = c.Request.URL.Path
		}
		attrs := []any{
			"method", c.Request.Method,
			"path", path,
			"status", c.Writer.Status(),
			"duration_ms", time.Since(start).Milliseconds(),
			"client_ip", c.ClientIP(),
		}
		if userID != nil {
			if id, ok := userID(c); ok && id != "" {
				attrs = append(attrs, "user_id", id)
			}
		}
		reqLog.Info("request", attrs...)
	}
}

func traceID(ctx context.Context) string {
	sc := trace.SpanContextFromContext(ctx)
	if !sc.IsValid() {
		return ""
	}
	return sc.TraceID().String()
}

// MaxBodyBytes rejects bodies larger than limit with 413 problem+json.
func MaxBodyBytes(limit int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.ContentLength > limit {
			WriteError(c, PayloadTooLarge("Request body must be at most 1 MB."))
			return
		}
		if c.Request.Body != nil {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		}
		c.Next()
	}
}

// Timeout cancels the request context after d.
func Timeout(d time.Duration) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), d)
		defer cancel()
		c.Request = c.Request.WithContext(ctx)
		c.Next()
	}
}
