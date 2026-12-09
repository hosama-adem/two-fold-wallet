import { describe, expect, it } from "vitest";

import { DEMO_BANNER, isDemoMode, publishedDemoOTP } from "./demo";

describe("demo mode", () => {
  it("keeps the portfolio sentence exact", () => {
    expect(DEMO_BANNER).toBe("Simulated money. Twofold is a portfolio project.");
  });

  it("hides the code until the build opts in", () => {
    expect(isDemoMode({})).toBe(false);
    expect(publishedDemoOTP({})).toBeNull();
  });

  it("publishes 424242 in demo mode", () => {
    expect(publishedDemoOTP({ NEXT_PUBLIC_DEMO_MODE: "true" })).toBe("424242");
  });
});
