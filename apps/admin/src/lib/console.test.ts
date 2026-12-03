import { describe, expect, it } from "vitest";

import { isActive, NAV, navFor } from "@/lib/nav";
import { ApiError, describeProblem } from "@/lib/problem";
import { sessionFromBody } from "@/lib/session-body";
import { groupSecret, isCompleteCode, sanitizeCode, secondsLeftInStep } from "@/lib/totp";

describe("navFor", () => {
  it("shows support only the overview and customers", () => {
    expect(navFor(["users.read"]).map((i) => i.label)).toEqual(["Overview", "Customers"]);
  });

  it("shows finance the books and nothing about people", () => {
    expect(navFor(["ledger.read", "reports.read"]).map((i) => i.label)).toEqual(["Overview", "Ledger", "Reports"]);
  });

  it("shows staff management to admins only", () => {
    expect(navFor(["users.read", "staff.manage", "audit.read"]).some((i) => i.href === "/staff")).toBe(true);
    expect(navFor(["users.read", "kyc.review", "users.freeze", "audit.read"]).some((i) => i.href === "/staff")).toBe(
      false,
    );
  });

  it("keeps the overview for a role with no permissions", () => {
    expect(navFor([])).toEqual([NAV[0]]);
  });
});

describe("isActive", () => {
  const overview = NAV[0]!;
  const staff = NAV.find((i) => i.href === "/staff")!;
  it("matches overview only at the root", () => {
    expect(isActive(overview, "/")).toBe(true);
    expect(isActive(overview, "/staff")).toBe(false);
  });
  it("matches nested paths but not prefixes of other words", () => {
    expect(isActive(staff, "/staff/abc")).toBe(true);
    expect(isActive(staff, "/staffing")).toBe(false);
  });
});

describe("TOTP input", () => {
  it("keeps six digits from pasted text", () => {
    expect(sanitizeCode(" 492 039 ")).toBe("492039");
    expect(sanitizeCode("4920391")).toBe("492039");
    expect(sanitizeCode("ab12")).toBe("12");
  });
  it("knows a complete code", () => {
    expect(isCompleteCode("492039")).toBe(true);
    expect(isCompleteCode("49203")).toBe(false);
  });
  it("groups a secret in fours", () => {
    expect(groupSecret("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")).toBe("GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ");
  });
  it("counts down the 30-second window", () => {
    expect(secondsLeftInStep(0)).toBe(30);
    expect(secondsLeftInStep(29_000)).toBe(1);
    expect(secondsLeftInStep(30_500)).toBe(30);
  });
});

describe("sessionFromBody", () => {
  it("moves the token out of what the browser sees", () => {
    const out = sessionFromBody({ access_token: "jwt", token_type: "Bearer", expires_in: 1800, staff: { id: "1" } });
    expect(out?.accessToken).toBe("jwt");
    expect(out?.expiresIn).toBe(1800);
    expect(JSON.stringify(out?.publicBody)).not.toContain("jwt");
  });
  it("ignores bodies that are not sessions", () => {
    expect(sessionFromBody({ next: "verify" })).toBeNull();
    expect(sessionFromBody({ access_token: "", expires_in: 1800 })).toBeNull();
    expect(sessionFromBody(null)).toBeNull();
  });
});

describe("describeProblem", () => {
  it("sends an expired challenge back to the password step", () => {
    const err = new ApiError(401, { code: "challenge_invalid" });
    expect(describeProblem(err).recovery).toBe("restart");
  });
  it("lets a wrong code be retried in place", () => {
    const err = new ApiError(401, { code: "invalid_totp" });
    expect(describeProblem(err)).toMatchObject({ recovery: "retry" });
  });
  it("names the lock time", () => {
    const err = new ApiError(403, { code: "staff_locked", locked_until: "2026-12-03T09:15:00Z" });
    expect(describeProblem(err).message).toMatch(/locked until \d{2}:\d{2}/);
  });
  it("covers network failures", () => {
    expect(describeProblem(new TypeError("fetch failed")).message).toMatch(/could not reach/);
  });
});
