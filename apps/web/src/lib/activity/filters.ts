/**
 * Activity filters live in the URL so a filtered view is shareable and the
 * back button restores it. Only values the history API understands survive.
 */

export const ACTIVITY_KINDS = [
  "p2p",
  "top_up",
  "cash_out",
  "merchant_payment",
  "money_request",
  "adjustment",
] as const;

export const ACTIVITY_STATUSES = [
  "pending",
  "processing",
  "needs_review",
  "completed",
  "failed",
  "reversed",
  "expired",
  "cancelled",
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export type ActivityFilters = {
  kind: ActivityKind | "";
  status: ActivityStatus | "";
  from: string;
  to: string;
};

export const KIND_LABEL: Record<ActivityKind, string> = {
  p2p: "Transfers",
  top_up: "Top-ups",
  cash_out: "Cash-outs",
  merchant_payment: "Payments",
  money_request: "Requests",
  adjustment: "Adjustments",
};

export const STATUS_LABEL: Record<ActivityStatus, string> = {
  pending: "Pending",
  processing: "Processing",
  needs_review: "Needs a quick review",
  completed: "Completed",
  failed: "Failed",
  reversed: "Reversed",
  expired: "Expired",
  cancelled: "Cancelled",
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseKind(raw: string | null): ActivityKind | "" {
  return raw && (ACTIVITY_KINDS as readonly string[]).includes(raw) ? (raw as ActivityKind) : "";
}

function parseStatus(raw: string | null): ActivityStatus | "" {
  return raw && (ACTIVITY_STATUSES as readonly string[]).includes(raw)
    ? (raw as ActivityStatus)
    : "";
}

function parseDate(raw: string | null): string {
  if (!raw || !DATE_ONLY.test(raw)) return "";
  const time = Date.parse(`${raw}T00:00:00Z`);
  return Number.isFinite(time) ? raw : "";
}

export function parseActivityFilters(input: string | URLSearchParams): ActivityFilters {
  const params =
    typeof input === "string"
      ? new URLSearchParams(input.startsWith("?") ? input.slice(1) : input)
      : input;
  return {
    kind: parseKind(params.get("kind")),
    status: parseStatus(params.get("status")),
    from: parseDate(params.get("from")),
    to: parseDate(params.get("to")),
  };
}

export function buildActivityHref(patch: Partial<ActivityFilters>, base?: ActivityFilters): string {
  const filters: ActivityFilters = {
    kind: patch.kind ?? base?.kind ?? "",
    status: patch.status ?? base?.status ?? "",
    from: patch.from !== undefined ? parseDate(patch.from || null) : (base?.from ?? ""),
    to: patch.to !== undefined ? parseDate(patch.to || null) : (base?.to ?? ""),
  };

  const params = new URLSearchParams();
  if (filters.kind) params.set("kind", filters.kind);
  if (filters.status) params.set("status", filters.status);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);

  const qs = params.toString();
  return qs ? `/activity?${qs}` : "/activity";
}

export function hasActiveFilters(filters: ActivityFilters): boolean {
  return Boolean(filters.kind || filters.status || filters.from || filters.to);
}

/**
 * Query params for GET /v1/transactions. `from` is an inclusive day start,
 * `to` is exclusive so a single day covers all of it (server treats `to` as
 * an exclusive upper bound).
 */
export function toQueryParams(filters: ActivityFilters): {
  kind?: ActivityKind;
  status?: ActivityStatus;
  from?: string;
  to?: string;
} {
  const params: {
    kind?: ActivityKind;
    status?: ActivityStatus;
    from?: string;
    to?: string;
  } = {};
  if (filters.kind) params.kind = filters.kind;
  if (filters.status) params.status = filters.status;
  if (filters.from) params.from = `${filters.from}T00:00:00Z`;
  if (filters.to) params.to = exclusiveDayEnd(filters.to);
  return params;
}

/** The instant one day after `date` (00:00Z), so `to` includes the chosen day. */
export function exclusiveDayEnd(date: string): string {
  const start = Date.parse(`${date}T00:00:00Z`);
  const next = new Date(start + 24 * 60 * 60 * 1000);
  return next.toISOString().replace(/\.\d{3}Z$/, "Z");
}
