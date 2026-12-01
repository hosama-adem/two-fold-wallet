import { cn } from "@/lib/utils";
import { requestStatusLabel } from "@/lib/request/status";

const DOT: Record<string, string> = {
  pending: "bg-warning",
  paid: "bg-success",
  declined: "bg-danger",
  cancelled: "bg-ink-muted",
  expired: "bg-ink-muted",
};

export function RequestStatusChip({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-caption font-semibold text-ink",
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", DOT[status] ?? "bg-ink-muted")} aria-hidden />
      {requestStatusLabel(status)}
    </span>
  );
}
