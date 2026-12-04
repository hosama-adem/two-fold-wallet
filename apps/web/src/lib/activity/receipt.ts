import type { components } from "@/api/schema";

import { customerStatusWords, REVIEW_SENTENCE } from "@/lib/activity/review-copy";
import { formatMoney } from "@/lib/money";

type Receipt = components["schemas"]["Receipt"];

export type ReceiptStepState = "done" | "current" | "failed";

export type ReceiptStep = {
  id: string;
  label: string;
  detail: string;
  state: ReceiptStepState;
};

const KIND_VERB: Record<string, string> = {
  p2p: "Transfer",
  top_up: "Top-up",
  cash_out: "Cash-out",
  merchant_payment: "Payment",
  money_request: "Request",
  adjustment: "Adjustment",
};

const FINAL_FAILED = new Set(["failed", "reversed", "cancelled", "expired"]);

/** A compact lifecycle for a receipt: created → settlement outcome. */
export function receiptTimeline(receipt: Receipt): ReceiptStep[] {
  const created: ReceiptStep = {
    id: "created",
    label: "Created",
    detail: receipt.created_at_addis,
    state: "done",
  };

  if (receipt.status === "completed") {
    return [
      created,
      { id: "settled", label: "Completed", detail: "Funds settled.", state: "done" },
    ];
  }

  if (receipt.status === "reversed") {
    return [
      { ...created, state: "done" },
      { id: "reversed", label: "Reversed", detail: "Funds returned to the payer.", state: "failed" },
    ];
  }

  if (receipt.status === "needs_review") {
    return [
      created,
      {
        id: "review",
        label: "Needs a quick review",
        detail: `${REVIEW_SENTENCE} We'll finish it or put the amount back.`,
        state: "current",
      },
    ];
  }

  if (FINAL_FAILED.has(receipt.status)) {
    return [
      created,
      {
        id: "failed",
        label: capitalize(receipt.status),
        detail: "No money moved.",
        state: "failed",
      },
    ];
  }

  return [
    created,
    {
      id: "pending",
      label: "In progress",
      detail: "Waiting for the provider to confirm.",
      state: "current",
    },
  ];
}

/** Plain-text summary used by the native share sheet / clipboard fallback. */
export function receiptShareText(receipt: Receipt): string {
  const kind = KIND_VERB[receipt.kind] ?? "Transaction";
  const amount = formatMoney(receipt.amount_minor, receipt.currency);
  const party =
    receipt.counterparty?.display_name ||
    receipt.counterparty?.handle ||
    receipt.counterparty?.phone_masked;
  const lines = [
    `Twofold ${kind}`,
    `${amount}${party ? ` · ${party}` : ""}`,
    `Status: ${customerStatusWords(receipt.status)}`,
    `Ref: ${receipt.reference}`,
    receipt.created_at_addis,
  ];
  return lines.join("\n");
}

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
}
