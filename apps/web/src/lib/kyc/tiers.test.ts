import { describe, expect, it } from "vitest";

import { nextTier, tierChoices, tierName } from "./tiers";

describe("tier names", () => {
  it("names the three caps people can stand on", () => {
    expect(tierName(0)).toBe("Starter");
    expect(tierName(1)).toBe("Verified");
    expect(tierName(2)).toBe("Business");
    expect(tierName(9)).toBe("Business");
  });

  it("offers the next tier only, and stops at Business", () => {
    expect(nextTier(0)).toBe(1);
    expect(tierChoices(0)).toEqual([1, 2]);
    expect(nextTier(1)).toBe(2);
    expect(tierChoices(1)).toEqual([2]);
    expect(nextTier(2)).toBeNull();
    expect(tierChoices(2)).toEqual([]);
  });
});
