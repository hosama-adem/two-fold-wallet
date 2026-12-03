import type { components } from "@/api/schema";
import { formatETB } from "@/lib/format";

type Schemas = components["schemas"];
export type TransactionKind = Schemas["TransactionKind"];
export type TransactionStatus = Schemas["TransactionStatus"];
type Account = Schemas["LedgerAccount"];
type Line = Schemas["JournalLine"];
type Record = Schemas["TransactionRecord"];
type Mismatch = Schemas["IntegrityMismatch"];
type Tone = "neutral" | "good" | "warn" | "bad" | "brand" | "copper";

export const KIND_LABEL: { [K in TransactionKind]: string } = {
  p2p: "Transfer",
  top_up: "Top-up",
  cash_out: "Cash-out",
  merchant_payment: "Merchant payment",
  money_request: "Money request",
  adjustment: "Adjustment",
};

export const STATUS_LABEL: { [S in TransactionStatus]: string } = {
  pending: "Pending",
  processing: "Processing",
  needs_review: "Needs review",
  completed: "Completed",
  failed: "Failed",
  reversed: "Reversed",
  expired: "Expired",
  cancelled: "Cancelled",
};

export function statusTone(status: TransactionStatus): Tone {
  switch (status) {
    case "completed":
      return "good";
    case "pending":
    case "processing":
      return "brand";
    case "needs_review":
      return "warn";
    case "failed":
      return "bad";
    case "reversed":
      return "copper";
    default:
      return "neutral";
  }
}

const PLATFORM_ACCOUNT: { [code: string]: string } = {
  "provider_clearing:telebirr": "telebirr clearing",
  "provider_clearing:chapa": "Chapa clearing",
  payouts_pending: "Payouts on the way",
  fee_revenue: "Fee revenue",
  suspense: "Suspense",
};

/** What a person calls the account: "Almaz's wallet", "Fee revenue". */
export function accountLabel(account: Account): string {
  if (account.merchant_name) return `${account.merchant_name} (shop wallet)`;
  if (account.owner_name) return `${account.owner_name}’s wallet`;
  return PLATFORM_ACCOUNT[account.code] ?? account.code;
}

/** One sentence a non-engineer can read aloud. */
export function describeTransaction(t: Record): string {
  const amount = formatETB(t.amount_minor);
  const from = t.from?.display_name ?? "Someone";
  const to = t.to?.display_name ?? "someone";
  const fee = t.fee_minor > 0 ? `, with a ${formatETB(t.fee_minor)} fee` : "";
  switch (t.kind) {
    case "top_up":
      return `${to} topped up ${amount} from a payment provider.`;
    case "cash_out":
      return `${from} cashed out ${amount} to a payment provider${fee}.`;
    case "merchant_payment":
      return `${from} paid ${to} ${amount} at the shop${fee}.`;
    case "money_request":
      return `${from} paid ${to}’s request for ${amount}${fee}.`;
    case "adjustment":
      return `An adjustment of ${amount} was booked.`;
    default:
      return `${from} sent ${amount} to ${to}${fee}.`;
  }
}

export type ColumnSums = { currency: string; debit: number; credit: number; net: number };

/**
 * Adds the debit and credit columns straight from the lines, so the page
 * shows its own arithmetic rather than repeating the server's totals.
 */
export function sumColumns(lines: readonly Line[]): ColumnSums[] {
  const byCurrency = new Map<string, ColumnSums>();
  for (const l of lines) {
    const sums = byCurrency.get(l.currency) ?? { currency: l.currency, debit: 0, credit: 0, net: 0 };
    sums.debit += l.debit_minor ?? 0;
    sums.credit += l.credit_minor ?? 0;
    sums.net = sums.debit - sums.credit;
    byCurrency.set(l.currency, sums);
  }
  return [...byCurrency.values()];
}

/** True when every currency on the journal nets to zero and both sides exist. */
export function addsUp(lines: readonly Line[]): boolean {
  const sums = sumColumns(lines);
  return lines.length >= 2 && sums.length > 0 && sums.every((s) => s.net === 0 && s.debit > 0);
}

/** Minor units in a ledger column: "1,234.50", or empty for the other column. */
export function column(minor: number | null): string {
  return minor === null ? "" : formatETB(minor).replace("ETB ", "");
}

export const MISMATCH_LABEL: { [T in Mismatch["type"]]: string } = {
  balance_cache: "Balance does not match its postings",
  global_imbalance: "All debits do not equal all credits",
  missing_in_books: "On the provider’s file, not in our books",
  missing_in_provider: "In our books, not on the provider’s file",
  field_mismatch: "Provider and books disagree",
  error: "The check could not finish",
};

/** The numbers behind a mismatch, in words. */
export function mismatchDetail(m: Mismatch): string {
  switch (m.type) {
    case "balance_cache":
      return `${m.code ?? "Account"}: shows ${formatETB(m.cached_minor ?? 0)}, postings add up to ${formatETB(
        m.recomputed_minor ?? 0,
      )}`;
    case "global_imbalance":
      return `Debits ${formatETB(m.debits_minor ?? 0)} · credits ${formatETB(m.credits_minor ?? 0)}`;
    default:
      return [m.provider_ref, m.detail].filter(Boolean).join(" · ");
  }
}

export type ExplorerFilters = {
  q: string;
  status: TransactionStatus | "";
  kind: TransactionKind | "";
  from: string;
  to: string;
  user_id: string;
};

export const EMPTY_FILTERS: ExplorerFilters = { q: "", status: "", kind: "", from: "", to: "", user_id: "" };

const FILTER_KEYS = Object.keys(EMPTY_FILTERS) as (keyof ExplorerFilters)[];

/** Reads the explorer's filters from the address bar. */
export function filtersFromParams(params: URLSearchParams): ExplorerFilters {
  const out = { ...EMPTY_FILTERS };
  for (const key of FILTER_KEYS) {
    const v = params.get(key)?.trim() ?? "";
    if (key === "status") out.status = v in STATUS_LABEL ? (v as TransactionStatus) : "";
    else if (key === "kind") out.kind = v in KIND_LABEL ? (v as TransactionKind) : "";
    else out[key] = v;
  }
  return out;
}

/** The address-bar form of the filters, without empty values. */
export function filtersToParams(f: ExplorerFilters): URLSearchParams {
  const out = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const v = f[key].trim();
    if (v) out.set(key, v);
  }
  return out;
}
