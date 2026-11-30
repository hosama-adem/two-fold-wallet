/**
 * Money display + input parsing for the customer app.
 * Server amounts are authoritative minors; UI never rounds mid-flow.
 */

const CURRENCY_DECIMALS: Record<string, number> = {
  ETB: 2,
};

export class MoneyParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyParseError";
  }
}

function decimalsFor(currency: string): number {
  const n = CURRENCY_DECIMALS[currency.toUpperCase()];
  if (n === undefined) {
    throw new MoneyParseError(`Unsupported currency: ${currency}`);
  }
  return n;
}

/**
 * formatMoney(10200, "ETB") → "ETB 102.00"
 * Always two decimal places; thousands grouped with commas.
 */
export function formatMoney(minor: number, currency: string): string {
  if (!Number.isFinite(minor) || !Number.isInteger(minor)) {
    throw new MoneyParseError("Amount must be a finite integer minor units value.");
  }
  const code = currency.toUpperCase();
  const decimals = decimalsFor(code);
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 10 ** decimals);
  const frac = abs % 10 ** decimals;
  const wholeGrouped = whole.toLocaleString("en-US");
  const fracPadded = String(frac).padStart(decimals, "0");
  const sign = negative ? "−" : "";
  return `${code} ${sign}${wholeGrouped}.${fracPadded}`;
}

/**
 * parseAmount("102.00") → 10200 (ETB minors).
 * Rejects more than two decimal places, empty input, and non-numeric junk.
 */
export function parseAmount(input: string, currency = "ETB"): number {
  const raw = input.trim();
  if (raw === "") {
    throw new MoneyParseError("Amount is required.");
  }
  if (/[eE]/.test(raw)) {
    throw new MoneyParseError("Scientific notation is not allowed.");
  }

  const decimals = decimalsFor(currency);
  // Optional leading minus, digits, optional group commas, optional .ff
  const match = /^-?(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?$/.exec(raw.replace(/\s/g, ""));
  if (!match) {
    throw new MoneyParseError("Enter a valid amount like 102.00.");
  }

  const frac = match[1];
  if (frac !== undefined && frac.length > decimals) {
    throw new MoneyParseError(`Use at most ${decimals} decimal places.`);
  }

  const normalized = raw.replace(/,/g, "");
  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  const fracPadded = (fracPart + "0".repeat(decimals)).slice(0, decimals);
  const minor = Number(wholePart) * 10 ** decimals + Number(fracPadded || "0");
  if (!Number.isSafeInteger(minor)) {
    throw new MoneyParseError("Amount is too large.");
  }
  return negative ? -minor : minor;
}
