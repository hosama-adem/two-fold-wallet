import { describe, expect, it } from "vitest";

import { buildSendHref, parseSendSearch, previousStep, resolveStep } from "./query";

describe("send URL state", () => {
  it("round-trips a draft through the query string", () => {
    const href = buildSendHref({
      step: "review",
      q: "@selam",
      amount: "1250",
      note: "Lunch",
    });
    expect(href.startsWith("/send?")).toBe(true);
    expect(parseSendSearch(href.slice("/send".length))).toEqual({
      step: "review",
      q: "@selam",
      amount: "1250",
      note: "Lunch",
      ref: "",
      review: false,
    });
  });

  it("falls back when the step or amount is not a draft we understand", () => {
    expect(parseSendSearch("step=wire&amount=12.50&q=%40ada").step).toBe("recipient");
    expect(parseSendSearch("step=pin&amount=12.50&q=%40ada").amount).toBe("");
    expect(parseSendSearch("").step).toBe("recipient");
  });

  it("strips control characters and caps the note", () => {
    const href = buildSendHref({
      step: "pin",
      q: "+251911000002",
      amount: "5000",
      note: `hello\u0000${"x".repeat(200)}`,
    });
    const draft = parseSendSearch(href.slice("/send".length));
    expect(draft.note).toHaveLength(140);
    expect(draft.note.startsWith("hello")).toBe(true);
    expect(draft.note.includes("\u0000")).toBe(false);
  });

  it("keeps a receipt reference only on the done step", () => {
    const href = buildSendHref({
      step: "done",
      q: "@ada",
      amount: "5000",
      ref: "tf-7k2m-9qxa",
    });
    expect(parseSendSearch(href.slice("/send".length)).ref).toBe("TF-7K2M-9QXA");
    expect(buildSendHref({ step: "review", ref: "TF-7K2M-9QXA" })).not.toContain("ref=");
  });

  it("walks backward one step and refuses a review with no amount", () => {
    expect(previousStep("review")).toBe("amount");
    expect(previousStep("recipient")).toBeNull();
    expect(previousStep("done")).toBe("review");
    expect(
      resolveStep({ step: "pin", q: "@ada", amount: "", note: "", ref: "", review: false }),
    ).toBe("amount");
    expect(
      resolveStep({ step: "done", q: "", amount: "", note: "", ref: "", review: false }),
    ).toBe("recipient");
  });
});
