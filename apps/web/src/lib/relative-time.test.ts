import { describe, expect, it } from "vitest";

import { formatRelativeTime } from "./relative-time";

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-12-02T12:00:00.000Z");

  it("formats recent buckets", () => {
    expect(formatRelativeTime("2026-12-02T11:59:30.000Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-02T11:45:00.000Z", now)).toBe("15m ago");
    expect(formatRelativeTime("2026-12-02T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2026-11-30T12:00:00.000Z", now)).toBe("2d ago");
  });
});
