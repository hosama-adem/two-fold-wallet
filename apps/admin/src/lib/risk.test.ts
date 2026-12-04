import { describe, expect, it } from "vitest";

import { leadRule, parseOutcome, parseStatus, ruleLabel } from "@/lib/risk";

describe("rule labels", () => {
  it("names a known rule in plain words", () => {
    expect(ruleLabel("amount_spike")).toBe("Much larger than usual");
  });

  it("does not invent a fraud label for an unknown code", () => {
    expect(ruleLabel("mystery")).toBe("A rule fired");
    expect(ruleLabel("mystery").toLowerCase()).not.toContain("fraud");
  });

  it("leads with the strongest rule", () => {
    expect(
      leadRule([
        { code: "velocity", outcome: "flag" },
        { code: "amount_spike", outcome: "hold" },
      ]),
    ).toBe("Much larger than usual");
  });

  it("keeps the waiting queue when the status is missing", () => {
    expect(parseStatus(null)).toBe("open");
    expect(parseStatus("cleared")).toBe("cleared");
    expect(parseStatus("nope")).toBe("open");
    expect(parseOutcome("hold")).toBe("hold");
    expect(parseOutcome("block")).toBe("");
  });
});
