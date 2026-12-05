package telemetry

import (
	"context"
	"encoding/json"

	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/trace"
)

// otelKey is stripped before a payload is shown to a customer. It rides on
// the outbox row only so a later River job can join the request that wrote it.
const otelKey = "_otel"

var tracePropagator = propagation.TraceContext{}

// Attach stores the current span on a JSON object payload. Non-objects and
// unsampled contexts are returned unchanged, byte for byte.
func Attach(ctx context.Context, payload []byte) []byte {
	sc := trace.SpanContextFromContext(ctx)
	if !sc.IsValid() || len(payload) == 0 {
		return payload
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(payload, &obj); err != nil || obj == nil {
		return payload
	}
	if _, exists := obj[otelKey]; exists {
		return payload
	}
	carrier := propagation.MapCarrier{}
	tracePropagator.Inject(ctx, carrier)
	if len(carrier) == 0 {
		return payload
	}
	raw, err := json.Marshal(carrier)
	if err != nil {
		return payload
	}
	obj[otelKey] = raw
	out, err := json.Marshal(obj)
	if err != nil {
		return payload
	}
	return out
}

// Continue pulls a stored trace off payload and makes it the remote parent of
// ctx, so a job inserted now is a child of the request that wrote the outbox
// row. The returned payload has the trace key removed.
func Continue(ctx context.Context, payload []byte) (context.Context, []byte) {
	parent, clean, ok := detach(payload)
	if !ok {
		return ctx, payload
	}
	sc := trace.SpanContextFromContext(parent)
	if !sc.IsValid() {
		return ctx, clean
	}
	return trace.ContextWithRemoteSpanContext(ctx, sc), clean
}

// StripTrace removes the trace key so notification data never stores it.
func StripTrace(payload []byte) []byte {
	_, clean, ok := detach(payload)
	if !ok {
		return payload
	}
	return clean
}

func detach(payload []byte) (context.Context, []byte, bool) {
	if len(payload) == 0 {
		return context.Background(), payload, false
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(payload, &obj); err != nil || obj == nil {
		return context.Background(), payload, false
	}
	raw, ok := obj[otelKey]
	if !ok {
		return context.Background(), payload, false
	}
	delete(obj, otelKey)
	out, err := json.Marshal(obj)
	if err != nil {
		return context.Background(), payload, false
	}
	carrier := propagation.MapCarrier{}
	if err := json.Unmarshal(raw, &carrier); err != nil {
		return context.Background(), out, true
	}
	parent := tracePropagator.Extract(context.Background(), carrier)
	return parent, out, true
}
