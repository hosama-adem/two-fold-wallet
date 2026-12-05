package telemetry

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"

	"github.com/riverqueue/river/rivertype"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/sdk/trace"
	oteltrace "go.opentelemetry.io/otel/trace"
)

func TestLogHandlerAddsTraceID(t *testing.T) {
	tp := trace.NewTracerProvider(trace.WithSampler(trace.AlwaysSample()))
	ctx, span := tp.Tracer("test").Start(context.Background(), "request")
	defer span.End()

	var buf bytes.Buffer
	log := WrapLogger(slog.New(slog.NewJSONHandler(&buf, nil)))
	log.InfoContext(ctx, "hello")

	line := buf.String()
	id := span.SpanContext().TraceID().String()
	if !strings.Contains(line, `"trace_id":"`+id+`"`) {
		t.Fatalf("log = %s", line)
	}
	if !strings.Contains(line, `"span_id":"`+span.SpanContext().SpanID().String()+`"`) {
		t.Fatalf("log = %s", line)
	}
}

func TestAttachContinueRoundTrip(t *testing.T) {
	tp := trace.NewTracerProvider(trace.WithSampler(trace.AlwaysSample()))
	ctx, span := tp.Tracer("test").Start(context.Background(), "request")
	defer span.End()

	raw := Attach(ctx, []byte(`{"reference":"TF1","amount_minor":100}`))
	if bytes.Equal(raw, []byte(`{"reference":"TF1","amount_minor":100}`)) {
		t.Fatal("expected trace key on payload")
	}

	parent, clean := Continue(context.Background(), raw)
	if bytes.Contains(clean, []byte(`"_otel"`)) {
		t.Fatalf("trace key leaked: %s", clean)
	}
	var body map[string]any
	if err := json.Unmarshal(clean, &body); err != nil {
		t.Fatal(err)
	}
	if body["reference"] != "TF1" {
		t.Fatalf("reference = %v", body["reference"])
	}
	got := oteltrace.SpanContextFromContext(parent)
	if got.TraceID() != span.SpanContext().TraceID() {
		t.Fatalf("trace id = %s", got.TraceID())
	}

	if stripped := StripTrace(raw); bytes.Contains(stripped, []byte(`"_otel"`)) {
		t.Fatalf("strip left the key: %s", stripped)
	}
	untouched := []byte(`{"reference":"TF1"}`)
	if !bytes.Equal(Attach(context.Background(), untouched), untouched) {
		t.Fatal("unsampled payload was rewritten")
	}
}

func TestRiverMiddlewareLinksJobToRequest(t *testing.T) {
	prev := otel.GetTracerProvider()
	tp := trace.NewTracerProvider(trace.WithSampler(trace.AlwaysSample()))
	otel.SetTracerProvider(tp)
	t.Cleanup(func() {
		otel.SetTracerProvider(prev)
		_ = tp.Shutdown(context.Background())
	})

	ctx, span := tp.Tracer("test").Start(context.Background(), "http")
	defer span.End()

	mw := NewRiverMiddleware()
	params := []*rivertype.JobInsertParams{{
		Kind:     "outbox.deliver",
		Metadata: []byte(`{"keep":true}`),
	}}
	if _, err := mw.InsertMany(ctx, params, func(context.Context) ([]*rivertype.JobInsertResult, error) {
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	var meta map[string]any
	if err := json.Unmarshal(params[0].Metadata, &meta); err != nil {
		t.Fatal(err)
	}
	if meta["keep"] != true {
		t.Fatalf("metadata lost: %s", params[0].Metadata)
	}
	tpParent, _ := meta["traceparent"].(string)
	if !strings.Contains(tpParent, span.SpanContext().TraceID().String()) {
		t.Fatalf("traceparent = %q", tpParent)
	}

	var worked oteltrace.TraceID
	err := mw.Work(context.Background(), &rivertype.JobRow{
		ID:       7,
		Kind:     "outbox.deliver",
		Metadata: params[0].Metadata,
	}, func(ctx context.Context) error {
		worked = oteltrace.SpanContextFromContext(ctx).TraceID()
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if worked != span.SpanContext().TraceID() {
		t.Fatalf("job trace = %s want %s", worked, span.SpanContext().TraceID())
	}
}
