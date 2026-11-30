import { describe, expect, it } from "vitest";

import { isFinalStatus, nextPollDelayMs } from "./poll";

describe("money status polling", () => {
  it("stops only on final states", () => {
    expect(isFinalStatus("pending")).toBe(false);
    expect(isFinalStatus("processing")).toBe(false);
    expect(isFinalStatus("needs_review")).toBe(false);
    expect(isFinalStatus("completed")).toBe(true);
    expect(isFinalStatus("failed")).toBe(true);
    expect(isFinalStatus("expired")).toBe(true);
  });

  it("backs off then caps at 8 seconds", () => {
    expect(nextPollDelayMs(0)).toBe(1000);
    expect(nextPollDelayMs(1)).toBe(2000);
    expect(nextPollDelayMs(2)).toBe(4000);
    expect(nextPollDelayMs(3)).toBe(8000);
    expect(nextPollDelayMs(10)).toBe(8000);
  });
});
