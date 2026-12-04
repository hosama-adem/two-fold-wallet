import { describe, expect, it } from "vitest";

import type { components } from "@/api/schema";

import { receiptShareText, receiptTimeline } from "./receipt";

type Receipt = components["schemas"]["Receipt"];

function receipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    reference: "TF-ABC123",
    created_at: "2026-11-30T09:00:00Z",
    created_at_addis: "30 Nov 2026, 12:00",
    amount_minor: 125000,
    fee_minor: 500,
    currency: "ETB",
    status: "completed",
    kind: "cash_out",
    direction: "out",
    balance_after_minor: 500000,
    counterparty: { display_name: "Abebe" },
    ...overrides,
  };
}

describe("receipt timeline", () => {
  it("shows a settled step when completed", () => {
    const steps = receiptTimeline(receipt());
    expect(steps.map((s) => s.state)).toEqual(["done", "done"]);
    expect(steps[1]!.label).toBe("Completed");
  });

  it("marks a failed outcome", () => {
    const steps = receiptTimeline(receipt({ status: "failed" }));
    expect(steps[1]!.state).toBe("failed");
  });

  it("keeps a current step while pending", () => {
    const steps = receiptTimeline(receipt({ status: "processing" }));
    expect(steps[1]!.state).toBe("current");
  });

  it("tells the customer a held payment needs a quick review", () => {
    const steps = receiptTimeline(receipt({ status: "needs_review", kind: "p2p" }));
    const text = `${steps[1]!.label} ${steps[1]!.detail} ${receiptShareText(receipt({ status: "needs_review", kind: "p2p" }))}`;
    expect(text).toContain("needs a quick review");
    expect(text.toLowerCase()).not.toContain("fraud");
  });
});

describe("receipt share text", () => {
  it("summarises amount, party, status, and reference", () => {
    const text = receiptShareText(receipt());
    expect(text).toContain("Twofold Cash-out");
    expect(text).toContain("Abebe");
    expect(text).toContain("Ref: TF-ABC123");
    expect(text).toContain("Status: Completed");
  });
});
