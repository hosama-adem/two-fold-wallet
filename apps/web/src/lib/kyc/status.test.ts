import { describe, expect, it } from "vitest";

import { visibleKYCStatus, type OpenKYC } from "./status";

const open: OpenKYC = {
  userId: "user",
  id: "sub",
  targetTier: 1,
  status: "submitted",
  createdAt: "2026-12-01T00:00:00Z",
};

describe("visible KYC status", () => {
  it("keeps the form clear until a submission exists", () => {
    expect(visibleKYCStatus(0, null)).toBe("form");
  });

  it("holds a resubmit while the application is still open", () => {
    expect(visibleKYCStatus(0, open)).toBe("submitted");
  });

  it("treats a tier that caught up as approved", () => {
    expect(visibleKYCStatus(1, open)).toBe("approved");
  });

  it("lets a rejection start again", () => {
    expect(visibleKYCStatus(0, { ...open, status: "rejected" })).toBe("rejected");
  });
});
