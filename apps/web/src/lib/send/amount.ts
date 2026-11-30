/**
 * Keypad amounts stay integer minor units the whole way.
 * Digits shift in from the right: 1 → 0.01, 12 → 0.12, 1250 → 12.50.
 * Never parseFloat.
 */

import { MoneyParseError } from "@/lib/money";

/** 9,999,999.99 ETB — still a safe integer in minor units. */
export const MAX_AMOUNT_MINOR = 999_999_999;

const DIGITS = /^\d+$/;

export function minorFromDigits(digits: string): number {
  if (digits === "") return 0;
  if (!DIGITS.test(digits)) {
    throw new MoneyParseError("Amount digits must be numeric.");
  }
  const minor = Number(digits);
  if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT_MINOR) {
    throw new MoneyParseError("Amount is too large.");
  }
  return minor;
}

/** Append one keypad digit. Rejects anything that is not 0–9 or would overflow. */
export function appendAmountDigit(digits: string, key: string): string {
  if (!/^\d$/.test(key)) return digits;
  const base = digits.replace(/^0+/, "");
  const next = `${base}${key}`.replace(/^0+/, "");
  if (next === "") return "";
  const minor = Number(next);
  if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT_MINOR) return digits;
  return next;
}

export function backspaceAmount(digits: string): string {
  return digits.slice(0, -1);
}

/** Whole birr preset (50 → 5000 minor digits). */
export function digitsFromWholeBirr(whole: number): string {
  if (!Number.isInteger(whole) || whole < 0) {
    throw new MoneyParseError("Preset must be a non-negative whole number of birr.");
  }
  const minor = whole * 100;
  if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT_MINOR) {
    throw new MoneyParseError("Amount is too large.");
  }
  return minor === 0 ? "" : String(minor);
}

export function isAmountDigits(value: string): boolean {
  if (value === "") return true;
  if (!DIGITS.test(value) || value.length > 12) return false;
  const minor = Number(value);
  return Number.isSafeInteger(minor) && minor <= MAX_AMOUNT_MINOR;
}
