/**
 * What the customer pointed at: a scanned or pasted QR payload, or a typed
 * merchant code. The browser only sorts the input; Twofold checks the
 * signature, so nothing here decides whether a code is genuine.
 */

export type MerchantTarget = { kind: "payload"; payload: string } | { kind: "code"; code: string };

const PAYLOAD_PREFIX = "twofold://pay?";
const MAX_PAYLOAD = 512;
/** Crockford base32 without I, L, O, U — the same set as receipt references. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Folds case, spaces, dashes, and the letters Crockford reads as digits. */
export function normalizeMerchantCode(raw: string): string | null {
  let out = "";
  for (const ch of raw.toUpperCase()) {
    if (ch === " " || ch === "-" || ch === "\t") continue;
    const folded = ch === "O" ? "0" : ch === "I" || ch === "L" ? "1" : ch;
    if (!CODE_ALPHABET.includes(folded)) return null;
    out += folded;
  }
  return out.length === 8 ? out : null;
}

export function formatMerchantCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function parseMerchantTarget(raw: string): MerchantTarget | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.toLowerCase().startsWith(PAYLOAD_PREFIX)) {
    return value.length <= MAX_PAYLOAD ? { kind: "payload", payload: value } : null;
  }
  const code = normalizeMerchantCode(value);
  return code ? { kind: "code", code: formatMerchantCode(code) } : null;
}

/** The fixed amount a payload claims, for display only — the server decides. */
export function payloadAmountMinor(payload: string): number | null {
  const match = /[?&]a=([1-9][0-9]{0,14})(?:&|$)/.exec(payload);
  return match ? Number(match[1]) : null;
}

export function targetBody(target: MerchantTarget): { payload: string } | { code: string } {
  return target.kind === "payload" ? { payload: target.payload } : { code: target.code };
}
