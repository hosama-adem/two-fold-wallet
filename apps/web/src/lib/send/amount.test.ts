import { describe, expect, it } from "vitest";

import { formatMoney } from "@/lib/money";

import {
  appendAmountDigit,
  backspaceAmount,
  digitsFromWholeBirr,
  isAmountDigits,
  minorFromDigits,
} from "./amount";

describe("amount keypad", () => {
  it("shifts digits in from the right as minor units", () => {
    let digits = "";
    for (const key of ["1", "2", "5", "0"]) {
      digits = appendAmountDigit(digits, key);
    }
    expect(digits).toBe("1250");
    expect(minorFromDigits(digits)).toBe(1250);
    expect(formatMoney(minorFromDigits(digits), "ETB")).toBe("ETB 12.50");
  });

  it("ignores letters and extra decimals", () => {
    expect(appendAmountDigit("12", ".")).toBe("12");
    expect(appendAmountDigit("12", "a")).toBe("12");
    expect(appendAmountDigit("", "0")).toBe("");
  });

  it("backspaces one minor digit", () => {
    expect(backspaceAmount("1250")).toBe("125");
    expect(backspaceAmount("")).toBe("");
  });

  it("builds presets as whole birr", () => {
    expect(digitsFromWholeBirr(100)).toBe("10000");
    expect(minorFromDigits(digitsFromWholeBirr(50))).toBe(5000);
  });

  it("rejects a non-digit draft", () => {
    expect(isAmountDigits("12.50")).toBe(false);
    expect(isAmountDigits("1250")).toBe(true);
    expect(() => minorFromDigits("12.50")).toThrow(/numeric/i);
  });
});
