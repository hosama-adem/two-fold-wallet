import { describe, expect, it } from "vitest";

import { MoneyParseError, formatMoney, parseAmount } from "./money";

describe("formatMoney", () => {
  it('formats 10200 ETB as "ETB 102.00"', () => {
    expect(formatMoney(10200, "ETB")).toBe("ETB 102.00");
  });

  it("groups thousands and pads cents", () => {
    expect(formatMoney(125050, "ETB")).toBe("ETB 1,250.50");
    expect(formatMoney(0, "ETB")).toBe("ETB 0.00");
    expect(formatMoney(5, "etb")).toBe("ETB 0.05");
  });

  it("prefixes minor negatives with a minus sign", () => {
    expect(formatMoney(-10200, "ETB")).toBe("ETB −102.00");
  });

  it("rejects non-integer minors", () => {
    expect(() => formatMoney(10.2, "ETB")).toThrow(MoneyParseError);
  });
});

describe("parseAmount", () => {
  it("parses two-decimal ETB into minors", () => {
    expect(parseAmount("102.00")).toBe(10200);
    expect(parseAmount("1,250.50")).toBe(125050);
    expect(parseAmount("0.05")).toBe(5);
    expect(parseAmount("100")).toBe(10000);
  });

  it("rejects three decimal places", () => {
    expect(() => parseAmount("102.001")).toThrow(MoneyParseError);
    expect(() => parseAmount("1.234")).toThrow(/decimal/i);
  });

  it("rejects empty and junk input", () => {
    expect(() => parseAmount("")).toThrow(MoneyParseError);
    expect(() => parseAmount("abc")).toThrow(MoneyParseError);
    expect(() => parseAmount("1e2")).toThrow(MoneyParseError);
  });
});
