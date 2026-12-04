import { describe, expect, it } from "vitest";

import {
  buildAskHref,
  buildPayHref,
  buildRequestsHref,
  parseAskSearch,
  parsePaySearch,
  parseRequestBox,
  previousAskStep,
  resolveAskStep,
  resolvePayStep,
} from "./query";

const REQUEST_ID = "550e8400-e29b-41d4-a716-446655440000";

describe("ask URL state", () => {
  it("round-trips a draft through the query string", () => {
    const href = buildAskHref({
      step: "confirm",
      q: "@selam",
      amount: "1250",
      note: "Lunch",
    });
    expect(href.startsWith("/request?")).toBe(true);
    expect(parseAskSearch(href.slice("/request".length))).toEqual({
      step: "confirm",
      q: "@selam",
      amount: "1250",
      note: "Lunch",
      id: "",
    });
  });

  it("keeps the created id only on the done step", () => {
    const href = buildAskHref({
      step: "done",
      q: "+251911000002",
      amount: "5000",
      id: REQUEST_ID,
    });
    expect(parseAskSearch(href.slice("/request".length)).id).toBe(REQUEST_ID);
    expect(parseAskSearch("step=confirm&id=" + REQUEST_ID).id).toBe("");
  });

  it("falls back when the step or amount is not a draft we understand", () => {
    expect(parseAskSearch("step=wire&amount=12.50&q=%40ada").step).toBe("payer");
    expect(parseAskSearch("step=note&amount=12.50&q=%40ada").amount).toBe("");
    expect(parseAskSearch("").step).toBe("payer");
    expect(resolveAskStep(parseAskSearch("step=confirm&q=%40ada"))).toBe("amount");
    expect(resolveAskStep(parseAskSearch("step=done"))).toBe("payer");
  });

  it("strips control characters and caps the note", () => {
    const href = buildAskHref({
      step: "note",
      q: "+251911000002",
      amount: "5000",
      note: `hello\u0000${"x".repeat(200)}`,
    });
    const draft = parseAskSearch(href.slice("/request".length));
    expect(draft.note).toHaveLength(140);
    expect(draft.note.startsWith("hello")).toBe(true);
    expect(draft.note.includes("\u0000")).toBe(false);
  });

  it("walks backward without returning to a sent request", () => {
    expect(previousAskStep("confirm")).toBe("note");
    expect(previousAskStep("note")).toBe("amount");
    expect(previousAskStep("amount")).toBe("payer");
    expect(previousAskStep("payer")).toBeNull();
    expect(previousAskStep("done")).toBeNull();
  });
});

describe("inbox and pay URL state", () => {
  it("defaults the box to incoming", () => {
    expect(parseRequestBox(null)).toBe("incoming");
    expect(parseRequestBox("side")).toBe("incoming");
    expect(parseRequestBox("outgoing")).toBe("outgoing");
    expect(buildRequestsHref("incoming")).toBe("/requests");
    expect(buildRequestsHref("outgoing")).toBe("/requests?box=outgoing");
  });

  it("round-trips a paid receipt on the request", () => {
    const href = buildPayHref(REQUEST_ID, {
      box: "incoming",
      step: "done",
      ref: "tf-7k2m-9qxa",
    });
    expect(parsePaySearch(href.slice(`/requests/${REQUEST_ID}`.length))).toEqual({
      box: "incoming",
      step: "done",
      ref: "TF-7K2M-9QXA",
      review: false,
    });
  });

  it("drops a done or pin step the request can no longer support", () => {
    expect(resolvePayStep({ box: "incoming", step: "done", ref: "", review: false }, "paid")).toBe("view");
    expect(resolvePayStep({ box: "incoming", step: "done", ref: "TF-7K2M-9QXA", review: false }, "paid")).toBe("done");
    expect(resolvePayStep({ box: "incoming", step: "done", ref: "TF-7K2M-9QXA", review: false }, "pending")).toBe("view");
    expect(resolvePayStep({ box: "incoming", step: "pin", ref: "", review: false }, "declined")).toBe("view");
    expect(resolvePayStep({ box: "outgoing", step: "pin", ref: "", review: false }, "pending")).toBe("pin");
  });
});
