export type Tier = 0 | 1 | 2;

export function asTier(value: number): Tier {
  if (value >= 2) return 2;
  if (value === 1) return 1;
  return 0;
}

export function tierName(tier: number): string {
  switch (asTier(tier)) {
    case 0:
      return "Starter";
    case 1:
      return "Verified";
    case 2:
      return "Business";
  }
}

export function tierSummary(tier: number): string {
  switch (asTier(tier)) {
    case 0:
      return "A smaller balance, and cash out stays closed.";
    case 1:
      return "Higher caps, and cash out is open.";
    case 2:
      return "The highest caps Twofold offers.";
  }
}

/** The tier a person can ask for next. Business has nowhere further to go. */
export function nextTier(tier: number): 1 | 2 | null {
  const current = asTier(tier);
  if (current >= 2) return null;
  return current === 0 ? 1 : 2;
}

export function tierChoices(tier: number): Array<1 | 2> {
  const current = asTier(tier);
  if (current >= 2) return [];
  if (current === 0) return [1, 2];
  return [2];
}
