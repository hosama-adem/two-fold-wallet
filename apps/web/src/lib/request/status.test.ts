import { describe, expect, it } from "vitest";

import { pendingCount, quoteRecipient, requestStatusLabel } from "./status";

describe("request status", () => {
  it("names every status the inbox shows", () => {
    expect(requestStatusLabel("pending")).toBe("Pending");
    expect(requestStatusLabel("paid")).toBe("Paid");
    expect(requestStatusLabel("declined")).toBe("Declined");
    expect(requestStatusLabel("cancelled")).toBe("Cancelled");
    expect(requestStatusLabel("expired")).toBe("Expired");
    expect(requestStatusLabel("completed")).toBe("Pending");
  });

  it("counts only requests still waiting", () => {
    expect(
      pendingCount([
        { status: "pending" },
        { status: "paid" },
        { status: "pending" },
        { status: "declined" },
      ]),
    ).toBe(2);
    expect(pendingCount([])).toBe(0);
  });

  it("quotes a fee only from an @handle", () => {
    expect(quoteRecipient({ handle: "selam" })).toBe("@selam");
    expect(quoteRecipient({ handle: "@selam" })).toBe("@selam");
    expect(quoteRecipient({ handle: "ab" })).toBe("");
    expect(quoteRecipient({})).toBe("");
  });
});
