package telemetry

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

const (
	// ServiceAPI is the resource name of cmd/api.
	ServiceAPI = "twofold-api"
	// ServiceWorker is the resource name of cmd/worker.
	ServiceWorker = "twofold-worker"
)

// Options configures one process's tracer.
type Options struct {
	ServiceName string
	// Endpoint is an OTLP HTTP base URL, for example http://127.0.0.1:4318.
	// Empty keeps spans in-process and still stamps trace ids onto logs.
	Endpoint string
	Log      *slog.Logger
}

// Start installs the global tracer and W3C propagator.
//
// The returned function flushes spans. It is safe to call when Tempo is down:
// export errors are the exporter's problem, not a reason to refuse traffic.
func Start(ctx context.Context, opts Options) func(context.Context) error {
	log := opts.Log
	if log == nil {
		log = slog.Default()
	}
	name := strings.TrimSpace(opts.ServiceName)
	if name == "" {
		name = ServiceAPI
	}

	res, err := resource.New(ctx,
		resource.WithTelemetrySDK(),
		resource.WithHost(),
		resource.WithAttributes(
			attribute.String("service.name", name),
			attribute.String("service.namespace", "twofold"),
		),
	)
	if err != nil {
		log.Error("otel resource", "error", err)
		res = resource.Default()
	}

	providerOpts := []sdktrace.TracerProviderOption{
		sdktrace.WithResource(res),
		sdktrace.WithSampler(sdktrace.ParentBased(sdktrace.AlwaysSample())),
	}

	endpoint := normalizeEndpoint(opts.Endpoint)
	if endpoint != "" {
		exp, expErr := otlptracehttp.New(ctx, otlptracehttp.WithEndpointURL(endpoint))
		if expErr != nil {
			log.Error("otlp exporter disabled", "error", expErr, "endpoint", endpoint)
		} else {
			providerOpts = append(providerOpts, sdktrace.WithBatcher(exp))
			log.Info("traces exporting", "endpoint", endpoint, "service", name)
		}
	} else {
		log.Info("traces in-process", "service", name, "hint", "set OTEL_EXPORTER_OTLP_ENDPOINT to export")
	}

	tp := sdktrace.NewTracerProvider(providerOpts...)
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
		propagation.TraceContext{},
		propagation.Baggage{},
	))

	return func(ctx context.Context) error {
		shutCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		return tp.Shutdown(shutCtx)
	}
}

func normalizeEndpoint(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if !strings.Contains(s, "://") {
		s = "http://" + s
	}
	return strings.TrimRight(s, "/")
}
