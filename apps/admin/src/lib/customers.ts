import type { components } from "@/api/schema";

export type CustomerStatus = components["schemas"]["CustomerStatus"];
export type ActivityKind = components["schemas"]["CustomerActivity"]["kind"];

export const CUSTOMER_STATUS: Record<CustomerStatus, string> = {
  pending_verification: "Unverified",
  active: "Active",
  suspended: "Suspended",
  closed: "Closed",
};

export function customerStatusTone(status: CustomerStatus): "good" | "warn" | "bad" | "neutral" {
  switch (status) {
    case "active":
      return "good";
    case "pending_verification":
      return "warn";
    case "suspended":
      return "bad";
    default:
      return "neutral";
  }
}

export const ACTIVITY_KIND: Record<ActivityKind, string> = {
  p2p: "Transfer",
  top_up: "Top-up",
  cash_out: "Cash-out",
  merchant_payment: "Merchant payment",
  money_request: "Money request",
  adjustment: "Adjustment",
};

/** "full_name" → "Full name", "tin" → "TIN". */
export function fieldLabel(key: string): string {
  const known: Record<string, string> = {
    tin: "TIN",
    national_id: "National ID",
    date_of_birth: "Date of birth",
  };
  if (known[key]) return known[key];
  const words = key.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
