import type { components } from "@/api/schema";

export type Adjustment = components["schemas"]["Adjustment"];
export type AdjustmentLine = components["schemas"]["AdjustmentLine"];
export type AdjustmentStatus = components["schemas"]["AdjustmentStatus"];
export type LedgerAccount = components["schemas"]["LedgerAccount"];

export const MIN_NARRATIVE = 3;
export const MAX_NARRATIVE = 500;

const MAX_MINOR = 1_000_000_000_000_000;

/** Birrs typed by a person, as santim. Three decimals and zero are refused. */
export function parseBirr(raw: string): number | null {
  const v = raw.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const [whole, frac = ""] = v.split(".");
  const cents = (frac + "00").slice(0, 2);
  const minor = Number(whole) * 100 + Number(cents);
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_MINOR) return null;
  return minor;
}

export function narrativeProblem(reason: string): string | null {
  const n = [...reason.trim()].length;
  if (n < MIN_NARRATIVE) return `Write a reason of at least ${MIN_NARRATIVE} characters.`;
  if (n > MAX_NARRATIVE) return `Keep the reason under ${MAX_NARRATIVE} characters.`;
  return null;
}

export function evidenceProblem(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.length > 500 || /\s/.test(v)) return "Evidence has to be an https link.";
  try {
    const u = new URL(v);
    if (u.protocol !== "https:") return "Evidence has to be an https link.";
  } catch {
    return "Evidence has to be an https link.";
  }
  return null;
}

export type MoneyLine = { direction: "debit" | "credit"; amount_minor: number };

export type ColumnBalance = { debit: number; credit: number; difference: number; balanced: boolean };

/**
 * The page's own arithmetic. A draft is balanced only when there are two or
 * more lines and the debit column equals the credit column.
 */
export function columnBalance(lines: readonly MoneyLine[]): ColumnBalance {
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    if (line.direction === "debit") debit += line.amount_minor;
    else credit += line.amount_minor;
  }
  return {
    debit,
    credit,
    difference: debit - credit,
    balanced: lines.length >= 2 && debit > 0 && debit === credit,
  };
}

/** Four eyes: the person who drafted a row cannot decide it. */
export function canDecide(actorId: string, createdBy: string): boolean {
  return actorId !== "" && actorId !== createdBy;
}
