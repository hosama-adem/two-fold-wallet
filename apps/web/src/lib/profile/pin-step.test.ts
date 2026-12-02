import { describe, expect, it } from "vitest";

import { pinStepPrompt, resolvePinStep } from "./pin-step";

describe("resolvePinStep", () => {
  it("starts at the current PIN", () => {
    expect(resolvePinStep(null, 0, 0)).toBe("current");
    expect(resolvePinStep("next", 0, 0)).toBe("current");
    expect(resolvePinStep("confirm", 4, 0)).toBe("next");
  });

  it("advances only when the earlier digits are still in memory", () => {
    expect(resolvePinStep("next", 4, 0)).toBe("next");
    expect(resolvePinStep("confirm", 4, 4)).toBe("confirm");
  });
});

describe("pinStepPrompt", () => {
  it("says what the four digits are for", () => {
    expect(pinStepPrompt("current")).toBe("Enter your current PIN.");
    expect(pinStepPrompt("next")).toBe("Choose a new PIN.");
    expect(pinStepPrompt("confirm")).toBe("Enter the new PIN again.");
  });
});
