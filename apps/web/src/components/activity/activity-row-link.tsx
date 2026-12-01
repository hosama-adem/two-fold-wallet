"use client";

import Link from "next/link";

import type { components } from "@/api/schema";
import { StatusChip } from "@/components/home/status-chip";
import { MoneyText } from "@/components/money/money-text";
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
  if (item.signed_amount_minor > 0) return "text-ledger-credit";
  if (item.signed_amount_minor < 0) return "text-ledger-debit";
  return "text-ink";
}

/** A history row that opens its receipt. Used in the full activity list. */
export function ActivityRowLink({ item }: { item: HistoryItem }) {
  const { hidden } = useHideBalances();

  return (
    <li className="border-b border-line/70 last:border-b-0">
      <Link
        href={`/activity/${encodeURIComponent(item.reference)}`}
        className="flex items-center justify-between gap-3 py-3 transition-colors hover:bg-muted/40 focus-visible:rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 space-y-0.5">
          <span className="flex items-center gap-2">
            <span className="truncate text-body font-semibold text-ink">{titleFor(item)}</span>
            <StatusChip status={item.status} />
          </span>
          <span className="block text-caption text-ink-muted">
            {KIND_LABEL[item.kind] ?? item.kind}
            <span aria-hidden="true"> · </span>
            <time dateTime={item.created_at}>{formatRelativeTime(item.created_at)}</time>
          </span>
        </span>
        <MoneyText
          minor={item.signed_amount_minor}
          currency={item.currency}
          signed
          hidden={hidden}
          className={cn("shrink-0 text-amount", amountClass(item))}
        />
      </Link>
    </li>
  );
}
