import type { RiskRule } from "@/lib/api";

/** Plain names for the rule codes stored on a decision. Staff-facing only. */
export const RULE_LABEL: Record<string, string> = {
  velocity: "Many sends in a short window",
  new_recipients: "Many new people",
  amount_spike: "Much larger than usual",
  new_device: "New device, and a large amount",
  rapid_in_out: "Money arrived, then left quickly",
  frozen_counterpart: "The recipient account is frozen",
  evaluator_error: "The check could not finish, so the money was held",
};

export function ruleLabel(code: string): string {
  return RULE_LABEL[code] ?? "A rule fired";
}

const RANK: Record<string, number> = { block: 3, hold: 2, flag: 1, allow: 0 };

/** The strongest rule, which is the one that decided the outcome. */
export function leadRule(rules: readonly Pick<RiskRule, "code" | "outcome">[]): string {
  if (rules.length === 0) return "No rule detail was stored";
  let best = rules[0]!;
  for (const rule of rules) {
    if ((RANK[rule.outcome] ?? 0) > (RANK[best.outcome] ?? 0)) best = rule;
  }
  return ruleLabel(best.code);
}

export const STATUS_FILTER = [
  { id: "open", label: "Waiting" },
  { id: "cleared", label: "Cleared" },
  { id: "confirmed", label: "Confirmed" },
] as const;

export const OUTCOME_FILTER = [
  { id: "", label: "All" },
  { id: "hold", label: "Held payments" },
  { id: "flag", label: "Flags only" },
] as const;

export type RiskStatusFilter = (typeof STATUS_FILTER)[number]["id"];
export type RiskOutcomeFilter = (typeof OUTCOME_FILTER)[number]["id"];

export function parseStatus(raw: string | null): RiskStatusFilter {
  return STATUS_FILTER.some((item) => item.id === raw) ? (raw as RiskStatusFilter) : "open";
}

export function parseOutcome(raw: string | null): RiskOutcomeFilter {
  return OUTCOME_FILTER.some((item) => item.id === raw) ? (raw as RiskOutcomeFilter) : "";
}
