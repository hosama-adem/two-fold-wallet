import { describe, expect, it } from "vitest";

import { buildCashOutHref, parseCashOutSearch, resolveCashOutStep } from "./query";

const DEST = "018f7b2c-1a2b-7c3d-8e4f-5a6b7c8d9e0f";

describe("cash-out URL state", () => {
  it("round-trips destination and amount", () => {
    const href = buildCashOutHref({
      step: "review",
      destinationId: DEST,
      amount: "20000",
    });
    expect(parseCashOutSearch(href.slice("/cash-out".length))).toEqual({
      step: "review",
      destinationId: DEST,
      amount: "20000",
      id: "",
    });
  });

  it("refuses status without an id", () => {
    expect(
      resolveCashOutStep({
        step: "status",
        destinationId: DEST,
        amount: "20000",
        id: "",
      }),
    ).toBe("review");
  });
});
