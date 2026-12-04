import { describe, expect, it } from "vitest";

import { canDecide, columnBalance, evidenceProblem, narrativeProblem, parseBirr } from "@/lib/adjustments";

describe("parseBirr", () => {
  it("reads birr as santim and keeps two decimals", () => {
    expect(parseBirr("100")).toBe(10_000);
    expect(parseBirr("100.5")).toBe(10_050);
    expect(parseBirr("100.50")).toBe(10_050);
    expect(parseBirr("1,000.00")).toBe(100_000);
  });

  it("refuses a third decimal, zero, and a sign", () => {
    expect(parseBirr("100.555")).toBeNull();
    expect(parseBirr("0")).toBeNull();
    expect(parseBirr("0.00")).toBeNull();
    expect(parseBirr("-1")).toBeNull();
    expect(parseBirr("")).toBeNull();
    expect(parseBirr("10.2.3")).toBeNull();
  });
});

describe("columnBalance", () => {
  it("is balanced only when both columns match and there are two lines", () => {
    expect(
      columnBalance([
        { direction: "debit", amount_minor: 25_000 },
        { direction: "credit", amount_minor: 25_000 },
      ]),
    ).toMatchObject({ debit: 25_000, credit: 25_000, difference: 0, balanced: true });
  });

  it("shows the difference the page will refuse to save", () => {
    const got = columnBalance([
      { direction: "debit", amount_minor: 10_000 },
      { direction: "credit", amount_minor: 9_000 },
    ]);
    expect(got.balanced).toBe(false);
    expect(got.difference).toBe(1_000);
  });

  it("does not call one line a journal", () => {
    expect(columnBalance([{ direction: "debit", amount_minor: 100 }]).balanced).toBe(false);
  });
});

describe("canDecide", () => {
  it("refuses the person who drafted the adjustment", () => {
    expect(canDecide("maker", "maker")).toBe(false);
    expect(canDecide("checker", "maker")).toBe(true);
    expect(canDecide("", "maker")).toBe(false);
  });
});

describe("draft words", () => {
  it("asks for a reason and an https link", () => {
    expect(narrativeProblem("no")).not.toBeNull();
    expect(narrativeProblem("Suspense from Tuesday")).toBeNull();
    expect(evidenceProblem("")).toBeNull();
    expect(evidenceProblem("http://files.example/a.pdf")).not.toBeNull();
    expect(evidenceProblem("https://files.example/a.pdf")).toBeNull();
  });
});
