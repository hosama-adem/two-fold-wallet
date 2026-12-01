/**
 * Cash-out fee without a preview endpoint.
 * Seed (00014_fee_rules): cash_out tier 0 = flat 5.00 ETB.
 * fee.Service returns 0 when no rule matches the user's tier.
 */

/** Matches migration 00014 cash_out tier 0. */
export const CASH_OUT_FEE_TIER0_MINOR = 500;

export function cashOutFeeMinor(kycTier: number): number {
  if (kycTier === 0) return CASH_OUT_FEE_TIER0_MINOR;
  return 0;
}

/** Pull the new fee from a fee_changed problem detail when the seed guess is stale. */
export function parseFeeChangedMinor(detail?: string): number | null {
  if (!detail) return null;
  const match = /fee is now (\d+)/i.exec(detail);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
