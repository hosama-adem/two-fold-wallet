"use client";

import type { components } from "@/api/schema";
import { MoneyText } from "@/components/money/money-text";
import { StatusChip } from "@/components/home/status-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useHideBalances } from "@/hooks/use-hide-balances";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

type HistoryItem = components["schemas"]["HistoryItem"];

const KIND_LABEL: Record<string, string> = {
  p2p: "Transfer",
  top_up: "Top up",
  cash_out: "Cash out",
  merchant_payment: "Payment",
  money_request: "Request",
  adjustment: "Adjustment",
};

function titleFor(item: HistoryItem): string {
  const name =
    item.counterparty?.display_name ||
    item.counterparty?.handle ||
    item.counterparty?.phone_masked;
  if (name) {
    if (item.direction === "in") return `From ${name}`;
    if (item.direction === "out") return `To ${name}`;
    return name;
  }
  return KIND_LABEL[item.kind] ?? item.kind;
}

function amountClass(item: HistoryItem): string {
  if (item.status === "failed" || item.status === "cancelled" || item.status === "expired") {
    return "text-ink-muted line-through";
  }
  if (item.signed_amount_minor > 0) {
    return "text-ledger-credit";
  }
  if (item.signed_amount_minor < 0) {
    return "text-ledger-debit";
  }
  return "text-ink";
}

export function ActivityRow({ item }: { item: HistoryItem }) {
  const { hidden } = useHideBalances();
  const pending =
    item.status === "pending" || item.status === "processing" || item.status === "needs_review";

  return (
    <li
      className={cn(
        "flex items-center justify-between gap-3 border-b border-line/70 py-3 last:border-b-0",
        pending && "opacity-95",
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-2">
          <p className="truncate text-body font-semibold text-ink">{titleFor(item)}</p>
          <StatusChip status={item.status} />
        </div>
        <p className="text-caption text-ink-muted">
          {KIND_LABEL[item.kind] ?? item.kind}
          <span aria-hidden="true"> · </span>
          <time dateTime={item.created_at}>{formatRelativeTime(item.created_at)}</time>
        </p>
      </div>
      <MoneyText
        minor={item.signed_amount_minor}
        currency={item.currency}
        signed
        hidden={hidden}
        className={cn("shrink-0 text-amount", amountClass(item))}
      />
    </li>
  );
}

export function ActivityRowSkeleton() {
  return (
    <li className="flex items-center justify-between gap-3 border-b border-line/70 py-3 last:border-b-0">
      <div className="space-y-2">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-3 w-24" />
      </div>
      <Skeleton className="h-4 w-20" />
    </li>
  );
}
