// Package telemetry wires OpenTelemetry traces through the API, Postgres, and
// River, and puts the trace id on slog lines that carry a context.
//
// Local runs sample every span. Point OTEL_EXPORTER_OTLP_ENDPOINT at Tempo
// when the observability compose file is up. With the endpoint unset, spans
// still exist in-process so logs can carry a trace id.
package telemetry
