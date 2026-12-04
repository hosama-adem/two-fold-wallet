import { REVIEW_SENTENCE } from "@/lib/activity/review-copy";
import { cn } from "@/lib/utils";

type StatusTone = "pending" | "failed" | "completed" | "neutral";

function toneFor(status: string): StatusTone {
  switch (status) {
    case "pending":
    case "processing":
    case "needs_review":
      return "pending";
    case "failed":
    case "reversed":
    case "expired":
    case "cancelled":
      return "failed";
    case "completed":
      return "completed";
    default:
      return "neutral";
  }
}

const TONE_CLASS: Record<StatusTone, string> = {
  pending: "bg-warning/15 text-warning",
  failed: "bg-danger/15 text-danger",
  completed: "bg-success/15 text-success",
  neutral: "bg-muted text-ink-muted",
};

const LABEL: Record<StatusTone, string> = {
  pending: "Pending",
  failed: "Failed",
  completed: "Done",
  neutral: "Open",
};

export function StatusChip({ status, className }: { status: string; className?: string }) {
  const tone = toneFor(status);
  if (tone === "completed") {
    return null;
  }
  if (status === "needs_review") {
    return (
      <span
        className={cn(
          "inline-flex items-center rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold",
          TONE_CLASS.pending,
          className,
        )}
      >
        {REVIEW_SENTENCE.replace(/\.$/, "")}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide",
        TONE_CLASS[tone],
        className,
      )}
    >
      {LABEL[tone]}
    </span>
  );
}
