import type { components } from "@/api/schema";

export type MoneyRequest = components["schemas"]["MoneyRequest"];
export type RequestStatus = MoneyRequest["status"];

const LABELS: Record<RequestStatus, string> = {
  pending: "Pending",
  paid: "Paid",
  declined: "Declined",
  cancelled: "Cancelled",
  expired: "Expired",
};

export function requestStatusLabel(status: string): string {
  if (status in LABELS) return LABELS[status as RequestStatus];
  return "Pending";
}

export function pendingCount(items: { status: string }[]): number {
  return items.reduce((count, item) => (item.status === "pending" ? count + 1 : count), 0);
}

/** Preview needs a real @handle. A masked phone cannot price the fee. */
export function quoteRecipient(party: { handle?: string }): string {
  const handle = (party.handle ?? "").trim().replace(/^@/, "");
  if (handle.length < 3 || /\s/.test(handle)) return "";
  return `@${handle}`;
}

export function formatRequestExpiry(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  return new Date(then).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}
