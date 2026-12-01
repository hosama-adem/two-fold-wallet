import { describe, expect, it } from "vitest";

import { cashOutFeeMinor, parseFeeChangedMinor } from "./fee";

describe("cash-out fee", () => {
  it("uses the seeded flat fee for tier 0 and zero when no rule exists", () => {
    expect(cashOutFeeMinor(0)).toBe(500);
    expect(cashOutFeeMinor(1)).toBe(0);
    expect(cashOutFeeMinor(2)).toBe(0);
  });

  it("reads the server fee from a fee_changed detail", () => {
    expect(
      parseFeeChangedMinor("Fee changed: you expected 500 minor units but the fee is now 0."),
    ).toBe(0);
    expect(parseFeeChangedMinor("unrelated")).toBeNull();
  });
});
