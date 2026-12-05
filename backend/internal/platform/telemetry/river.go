package telemetry

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/trace"

	"github.com/hosama-adem/twofold/backend/internal/platform/metrics"
)

// RiverMiddleware carries W3C trace context in River job metadata.
//
// Insert starts a producer span and writes its traceparent onto the job.
// Work continues that trace, so a deliver job stays on the request that
// enqueued the outbox row even though it runs later.
type RiverMiddleware struct {
	river.MiddlewareDefaults
}

// NewRiverMiddleware returns middleware for river.Config.Middleware.
func NewRiverMiddleware() *RiverMiddleware {
	return &RiverMiddleware{}
}

func tracer() trace.Tracer {
	return otel.Tracer("github.com/hosama-adem/twofold/backend/internal/platform/telemetry")
}

// InsertMany implements rivertype.JobInsertMiddleware.
func (m *RiverMiddleware) InsertMany(
	ctx context.Context,
	params []*rivertype.JobInsertParams,
	doInner func(context.Context) ([]*rivertype.JobInsertResult, error),
) ([]*rivertype.JobInsertResult, error) {
	ctx, span := tracer().Start(ctx, "river.insert",
		trace.WithSpanKind(trace.SpanKindProducer),
		trace.WithAttributes(attribute.Int("river.jobs", len(params))),
	)
	defer span.End()

	carrier := propagation.MapCarrier{}
	tracePropagator.Inject(ctx, carrier)
	if len(carrier) > 0 {
		for _, p := range params {
			if p == nil {
				continue
			}
			p.Metadata = mergeTrace(p.Metadata, carrier)
		}
	}
	res, err := doInner(ctx)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, "insert failed")
	}
	return res, err
}

// Work implements rivertype.WorkerMiddleware.
func (m *RiverMiddleware) Work(
	ctx context.Context,
	job *rivertype.JobRow,
	doInner func(context.Context) error,
) error {
	kind := "river.job"
	var id int64
	if job != nil {
		if job.Kind != "" {
			kind = job.Kind
		}
		id = job.ID
		ctx = extractTrace(ctx, job.Metadata)
	}
	ctx, span := tracer().Start(ctx, kind,
		trace.WithSpanKind(trace.SpanKindConsumer),
		trace.WithAttributes(
			attribute.String("river.job.kind", kind),
			attribute.Int64("river.job.id", id),
		),
	)
	defer span.End()

	start := time.Now()
	err := doInner(ctx)
	failed := err != nil && !errors.Is(err, context.Canceled)
	metrics.ObserveJob(kind, time.Since(start).Seconds(), failed)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, "job failed")
	}
	return err
}

func mergeTrace(meta []byte, carrier propagation.MapCarrier) []byte {
	obj := map[string]any{}
	if len(meta) > 0 {
		if err := json.Unmarshal(meta, &obj); err != nil {
			return meta
		}
	}
	for k, v := range carrier {
		obj[k] = v
	}
	out, err := json.Marshal(obj)
	if err != nil {
		return meta
	}
	return out
}

func extractTrace(ctx context.Context, meta []byte) context.Context {
	if len(meta) == 0 {
		return ctx
	}
	var obj map[string]any
	if err := json.Unmarshal(meta, &obj); err != nil {
		return ctx
	}
	carrier := propagation.MapCarrier{}
	for _, key := range []string{"traceparent", "tracestate"} {
		s, ok := obj[key].(string)
		if ok && s != "" {
			carrier[key] = s
		}
	}
	if len(carrier) == 0 {
		return ctx
	}
	parent := tracePropagator.Extract(context.Background(), carrier)
	sc := trace.SpanContextFromContext(parent)
	if !sc.IsValid() {
		return ctx
	}
	return trace.ContextWithRemoteSpanContext(ctx, sc)
}
