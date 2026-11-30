import { describe, expect, it } from "vitest";

import {
  MoneyParseError,
  amountInWords,
  amountInWordsSigned,
  formatMoney,
  formatSignedMoney,
  hiddenMoney,
  integerToWords,
  parseAmount,
} from "./money";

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

describe("formatSignedMoney", () => {
  it("marks credits and debits explicitly", () => {
    expect(formatSignedMoney(10200, "ETB")).toBe("ETB +102.00");
    expect(formatSignedMoney(-500, "ETB")).toBe("ETB −5.00");
    expect(formatSignedMoney(0, "ETB")).toBe("ETB 0.00");
  });
});

describe("hiddenMoney", () => {
  it("masks the numeric portion", () => {
    expect(hiddenMoney("ETB")).toBe("ETB ••••");
  });
});

describe("amountInWords", () => {
  it("speaks whole birr and cents", () => {
    expect(amountInWords(12550, "ETB")).toBe("one hundred twenty-five birr and fifty cents");
    expect(amountInWords(10200, "ETB")).toBe("one hundred two birr");
    expect(amountInWords(5, "ETB")).toBe("five cents");
    expect(amountInWords(0, "ETB")).toBe("zero birr");
    expect(amountInWords(-100, "ETB")).toBe("minus one birr");
  });

  it("handles thousands", () => {
    expect(integerToWords(1250)).toBe("one thousand two hundred fifty");
    expect(amountInWords(125000, "ETB")).toBe("one thousand two hundred fifty birr");
  });

  it("labels signed movements for screen readers", () => {
    expect(amountInWordsSigned(10200)).toBe("credit of one hundred two birr");
    expect(amountInWordsSigned(-500)).toBe("debit of five birr");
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
