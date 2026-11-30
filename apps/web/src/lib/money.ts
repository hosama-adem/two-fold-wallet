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
 * formatSignedMoney(10200, "ETB") → "ETB +102.00"
 * formatSignedMoney(-500, "ETB") → "ETB −5.00"
 * Credits get +, debits get − (Unicode minus), zero stays unsigned.
 */
export function formatSignedMoney(signedMinor: number, currency: string): string {
  if (!Number.isFinite(signedMinor) || !Number.isInteger(signedMinor)) {
    throw new MoneyParseError("Amount must be a finite integer minor units value.");
  }
  if (signedMinor === 0) {
    return formatMoney(0, currency);
  }
  const code = currency.toUpperCase();
  const unsigned = formatMoney(Math.abs(signedMinor), currency);
  const rest = unsigned.slice(code.length + 1);
  const sign = signedMinor > 0 ? "+" : "−";
  return `${code} ${sign}${rest}`;
}

/** Visual placeholder when the user hides balances on screen. */
export function hiddenMoney(currency: string): string {
  return `${currency.toUpperCase()} ••••`;
}

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
] as const;

const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"] as const;

function underHundred(n: number): string {
  if (n < 20) {
    return ONES[n] ?? "zero";
  }
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  const tensWord = TENS[tens] ?? "";
  return ones === 0 ? tensWord : `${tensWord}-${ONES[ones]}`;
}

function underThousand(n: number): string {
  if (n < 100) {
    return underHundred(n);
  }
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const head = `${ONES[hundreds]} hundred`;
  return rest === 0 ? head : `${head} ${underHundred(rest)}`;
}

/** Convert a non-negative integer to English words (supports up to billions). */
export function integerToWords(n: number): string {
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    throw new MoneyParseError("Words require a non-negative integer.");
  }
  if (n < 1000) {
    return underThousand(n);
  }

  const scales: { value: number; label: string }[] = [
    { value: 1_000_000_000, label: "billion" },
    { value: 1_000_000, label: "million" },
    { value: 1_000, label: "thousand" },
  ];

  const parts: string[] = [];
  let remaining = n;
  for (const scale of scales) {
    if (remaining >= scale.value) {
      const count = Math.floor(remaining / scale.value);
      parts.push(`${underThousand(count)} ${scale.label}`);
      remaining %= scale.value;
    }
  }
  if (remaining > 0) {
    parts.push(underThousand(remaining));
  }
  return parts.join(" ");
}

/**
 * amountInWords(12550, "ETB") → "one hundred twenty-five birr and fifty cents"
 * Screen readers use this so amounts are not digit soup.
 */
export function amountInWords(minor: number, currency = "ETB"): string {
  if (!Number.isFinite(minor) || !Number.isInteger(minor)) {
    throw new MoneyParseError("Amount must be a finite integer minor units value.");
  }
  const code = currency.toUpperCase();
  const decimals = decimalsFor(code);
  if (decimals !== 2 || code !== "ETB") {
    throw new MoneyParseError(`Spoken amounts only support ETB, got ${currency}`);
  }

  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;

  let phrase: string;
  if (whole === 0 && cents === 0) {
    phrase = "zero birr";
  } else if (whole === 0) {
    phrase = `${integerToWords(cents)} ${cents === 1 ? "cent" : "cents"}`;
  } else if (cents === 0) {
    phrase = `${integerToWords(whole)} birr`;
  } else {
    phrase = `${integerToWords(whole)} birr and ${integerToWords(cents)} ${cents === 1 ? "cent" : "cents"}`;
  }

  return negative ? `minus ${phrase}` : phrase;
}

/**
 * Spoken label for a signed ledger movement.
 * amountInWordsSigned(10200) → "credit of one hundred two birr"
 */
export function amountInWordsSigned(signedMinor: number, currency = "ETB"): string {
  if (signedMinor === 0) {
    return amountInWords(0, currency);
  }
  const words = amountInWords(Math.abs(signedMinor), currency);
  return signedMinor > 0 ? `credit of ${words}` : `debit of ${words}`;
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
