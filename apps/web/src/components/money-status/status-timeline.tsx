import type { ReactNode } from "react";

import type { StatusCopy, TimelineStep } from "@/lib/money-status/copy";
import { cn } from "@/lib/utils";

type StatusTimelineProps = {
  copy: StatusCopy;
  steps: TimelineStep[];
  polling?: boolean;
  reference?: string | undefined;
  amountSlot?: ReactNode | null;
  actions?: ReactNode;
};

export function StatusTimeline({
  copy,
  steps,
  polling = false,
  reference,
  amountSlot,
  actions,
}: StatusTimelineProps) {
  return (
    <section className="animate-fade-up space-y-6" aria-labelledby="status-title">
      <div className="space-y-2">
        <p
          className={cn(
            "inline-flex rounded-md px-2 py-1 text-caption font-semibold uppercase tracking-[0.14em]",
            copy.tone === "done" && "animate-stamp-in origin-left bg-success/15 text-success",
            copy.tone === "failed" && "bg-danger/15 text-danger",
            copy.tone === "pending" && "bg-warning/15 text-warning",
            copy.tone === "neutral" && "bg-muted text-ink-muted",
          )}
        >
          {copy.tone === "done" ? "Recorded" : copy.tone === "failed" ? "Not completed" : "In progress"}
        </p>
        <h1 id="status-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          {copy.title}
        </h1>
        <p className="text-body text-ink-muted">{copy.reason}</p>
        <p className="text-caption text-ink" role="status" aria-live="polite">
          {polling ? `Still checking… ${copy.next}` : copy.next}
        </p>
      </div>

      {amountSlot}

      <ol className="space-y-0" aria-label="Status timeline">
        {steps.map((step, index) => (
          <li key={step.id} className="flex gap-3">
            <div className="flex w-5 flex-col items-center">
              <span
                className={cn(
                  "mt-1 h-2.5 w-2.5 rounded-full",
                  step.state === "done" && "bg-highland",
                  step.state === "current" && "bg-copper",
                  step.state === "failed" && "bg-danger",
                  step.state === "upcoming" && "border border-line bg-surface",
                )}
                aria-hidden
              />
              {index < steps.length - 1 ? (
                <span className="mt-1 w-px flex-1 bg-line" aria-hidden />
              ) : null}
            </div>
            <div className={cn("pb-5", index === steps.length - 1 && "pb-0")}>
              <p
                className={cn(
                  "text-body font-semibold",
                  step.state === "failed" ? "text-danger" : "text-ink",
                )}
              >
                {step.label}
              </p>
              <p className="text-caption text-ink-muted">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      {reference ? (
        <p className="font-mono text-caption text-ink-muted">
          Reference <span className="text-ink">{reference}</span>
        </p>
      ) : null}

      {actions}
    </section>
  );
}
