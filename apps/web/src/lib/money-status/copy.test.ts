import { describe, expect, it } from "vitest";

import {
  cashOutStatusCopy,
  cashOutTimeline,
  topUpScenarioHint,
  topUpStatusCopy,
  topUpTimeline,
} from "./copy";

describe("status copy", () => {
  it("gives every pending state a reason and a next step", () => {
    for (const status of ["pending", "completed", "failed", "expired"]) {
      const copy = topUpStatusCopy(status);
      expect(copy.reason.length).toBeGreaterThan(0);
      expect(copy.next.length).toBeGreaterThan(0);
    }
    for (const status of ["processing", "needs_review", "completed", "failed"]) {
      const copy = cashOutStatusCopy(status);
      expect(copy.reason.length).toBeGreaterThan(0);
      expect(copy.next.length).toBeGreaterThan(0);
    }
  });

  it("marks a declined top-up and a refunded cash-out on the timeline", () => {
    const top = topUpTimeline("failed", "Telebirr");
    expect(top.some((step) => step.state === "failed")).toBe(true);
    expect(topUpStatusCopy("failed").title).toMatch(/declined/i);

    const out = cashOutTimeline("failed");
    expect(out.find((step) => step.id === "end")?.label).toBe("Refunded");
    expect(cashOutStatusCopy("failed").title).toMatch(/refunded/i);
  });

  it("uses the review sentence and never says fraud", () => {
    const copy = cashOutStatusCopy("needs_review");
    const text = `${copy.title} ${copy.reason} ${copy.next} ${cashOutTimeline("needs_review")
      .map((step) => `${step.label} ${step.detail}`)
      .join(" ")}`;
    expect(text).toContain("needs a quick review");
    expect(text.toLowerCase()).not.toContain("fraud");
  });

  it("explains simulator amount suffixes", () => {
    expect(topUpScenarioHint(1013)).toMatch(/decline/i);
    expect(topUpScenarioHint(1077)).toMatch(/delay/i);
    expect(topUpScenarioHint(1000)).toBeNull();
  });
});
