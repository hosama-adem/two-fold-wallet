import { describe, expect, it } from "vitest";

import { buildTopUpHref, parseTopUpSearch, resolveTopUpStep } from "./query";

describe("top-up URL state", () => {
  it("round-trips provider and amount", () => {
    const href = buildTopUpHref({
      step: "confirm",
      provider: "telebirr",
      amount: "10000",
    });
    expect(parseTopUpSearch(href.slice("/top-up".length))).toEqual({
      step: "confirm",
      provider: "telebirr",
      amount: "10000",
      id: "",
    });
  });

  it("keeps status only when an id is present", () => {
    expect(
      resolveTopUpStep({ step: "status", provider: "chapa", amount: "5000", id: "" }),
    ).toBe("confirm");
    const id = "018f7b2c-1a2b-7c3d-8e4f-5a6b7c8d9e0f";
    expect(
      resolveTopUpStep({ step: "status", provider: "chapa", amount: "5000", id }),
    ).toBe("status");
  });
});
