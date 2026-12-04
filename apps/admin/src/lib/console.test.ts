import { describe, expect, it } from "vitest";

import { fieldLabel } from "@/lib/customers";
import { formatAgo, formatETB, formatLimit, formatPhone, shortId, tierLabel } from "@/lib/format";
import {
  accountLabel,
  addsUp,
  column,
  describeTransaction,
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  mismatchDetail,
  sumColumns,
} from "@/lib/ledger";
import { isActive, NAV, navFor } from "@/lib/nav";
import { consequences, reasonProblem, type TierLimits } from "@/lib/review";
import { ApiError, describeProblem } from "@/lib/problem";
import { sessionFromBody } from "@/lib/session-body";
import { groupSecret, isCompleteCode, sanitizeCode, secondsLeftInStep } from "@/lib/totp";

describe("navFor", () => {
  it("shows support only the overview and customers", () => {
    expect(navFor(["users.read"]).map((i) => i.label)).toEqual(["Overview", "Customers"]);
  });

  it("shows finance the books and nothing about people", () => {
    expect(navFor(["ledger.read", "reports.read"]).map((i) => i.label)).toEqual([
      "Overview",
      "Transactions",
      "Integrity",
    ]);
  });

  it("shows finance adjustments once they can draft or approve", () => {
    expect(
      navFor(["ledger.read", "reports.read", "adjustments.draft", "adjustments.approve"]).map((i) => i.label),
    ).toEqual(["Overview", "Transactions", "Integrity", "Adjustments"]);
  });

  it("opens the audit trail for the roles that can read it", () => {
    const audit = NAV.find((i) => i.href === "/audit");
    expect(audit?.status).toBe("ready");
    expect(navFor(["users.read", "kyc.review", "users.freeze", "audit.read"]).some((i) => i.href === "/audit")).toBe(
      true,
    );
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
  it("refreshes when someone else decided first", () => {
    expect(describeProblem(new ApiError(409, { code: "kyc_already_decided" })).recovery).toBe("restart");
  });
});

const TIER_1: TierLimits = {
  per_txn_minor: 2_500_000,
  daily_minor: 5_000_000,
  monthly_minor: 30_000_000,
  max_balance_minor: 10_000_000,
  can_withdraw: true,
};

describe("consequences", () => {
  it("names the tier move and the new limits on approval", () => {
    const c = consequences({ kind: "approve", name: "Almaz", currentTier: 0, targetTier: 1, limits: TIER_1 });
    expect(c.effects[0]).toBe("Almaz moves from Tier 0 · Starter to Tier 1 · Verified the moment you confirm.");
    expect(c.effects[1]).toContain("ETB 25,000 per transfer");
    expect(c.effects[1]).toContain("ETB 50,000 a day");
    expect(c.effects[2]).toMatch(/can cash out/);
    expect(c.confirmLabel).toBe("Approve and move to Tier 1");
    expect(c.tone).toBe("go");
  });
  it("says the tier stays when the customer is already there", () => {
    const c = consequences({ kind: "approve", name: "Almaz", currentTier: 2, targetTier: 1, limits: TIER_1 });
    expect(c.effects[0]).toMatch(/already on Tier 2 · Business, so their tier and limits do not change/);
  });
  it("keeps the tier on rejection", () => {
    const c = consequences({ kind: "reject", name: "Almaz", currentTier: 0, targetTier: 1 });
    expect(c.effects[0]).toBe("Almaz stays on Tier 0 · Starter. Their limits do not change.");
    expect(c.tone).toBe("stop");
  });
  it("tells send-only from full", () => {
    const walletId = "0190f0a2-0000-7000-8000-00000000abcd";
    const sendOnly = consequences({ kind: "freeze", name: "Almaz", walletId, mode: "debit", currentMode: "none" });
    expect(sendOnly.effects).toEqual([
      "Almaz can no longer send money or cash out from wallet ••ABCD.",
      "Money sent to them still arrives.",
      "This starts the moment you confirm.",
    ]);
    const full = consequences({ kind: "freeze", name: "Almaz", walletId, mode: "full", currentMode: "debit" });
    expect(full.effects[1]).toMatch(/refused until the wallet is unfrozen/);
    const easing = consequences({ kind: "freeze", name: "Almaz", walletId, mode: "debit", currentMode: "full" });
    expect(easing.effects[1]).toBe("Money sent to them starts arriving again.");
  });
  it("shows the risk queue only to people who can review it", () => {
    expect(
      navFor(["users.read", "kyc.review", "users.freeze", "audit.read", "risk.review"]).some((i) => i.href === "/risk"),
    ).toBe(true);
    expect(navFor(["ledger.read", "reports.read", "adjustments.draft"]).some((i) => i.href === "/risk")).toBe(false);
  });

  it("says a release posts once and a return posts nothing", () => {
    const release = consequences({
      kind: "release-hold",
      name: "Hana",
      amount: "ETB 1,000.00",
      recipient: "Yonas",
    });
    expect(release.confirmLabel).toBe("Release the payment");
    expect(release.effects.join(" ").toLowerCase()).not.toContain("fraud");
    const back = consequences({ kind: "return-hold", name: "Hana", amount: "ETB 1,000.00" });
    expect(back.effects[0]).toMatch(/No journal/);
    expect(back.effects.join(" ").toLowerCase()).not.toContain("fraud");
  });

  it("says an approval posts a journal and a rejection posts nothing", () => {
    const post = consequences({ kind: "post-adjustment", amount: "ETB 250.00" });
    expect(post.effects[0]).toMatch(/journal is written/);
    expect(post.effects.join(" ")).toMatch(/No balance is edited/);
    expect(post.confirmLabel).toBe("Approve and post the journal");
    const reject = consequences({ kind: "reject-adjustment", amount: "ETB 250.00" });
    expect(reject.effects[0]).toMatch(/No journal is written/);
    expect(reject.tone).toBe("stop");
  });
});

describe("reasonProblem", () => {
  it("wants 3 to 200 characters after trimming", () => {
    expect(reasonProblem("  ok ")).toMatch(/at least 3/);
    expect(reasonProblem("Court order")).toBeNull();
    expect(reasonProblem("x".repeat(201))).toMatch(/under 200/);
  });
});

describe("formatting", () => {
  it("formats money and limits", () => {
    expect(formatETB(123_450)).toBe("ETB 1,234.50");
    expect(formatETB(-500)).toBe("−ETB 5.00");
    expect(formatLimit(2_500_000)).toBe("ETB 25,000");
  });
  it("groups Ethiopian numbers", () => {
    expect(formatPhone("+251911223344")).toBe("+251 91 122 3344");
    expect(formatPhone("+15551234567")).toBe("+15551234567");
  });
  it("labels tiers, ids, and KYC fields", () => {
    expect(tierLabel(1)).toBe("Tier 1 · Verified");
    expect(shortId("0190f0a2-0000-7000-8000-00000000abcd")).toBe("ABCD");
    expect(fieldLabel("full_name")).toBe("Full name");
    expect(fieldLabel("tin")).toBe("TIN");
  });
});

describe("ledger", () => {
  const line = (debit: number | null, credit: number | null, owner: string | null = null) => ({
    id: crypto.randomUUID(),
    account: {
      id: crypto.randomUUID(),
      code: owner ? "wallet" : "fee_revenue",
      type: owner ? ("liability" as const) : ("revenue" as const),
      owner_user_id: owner ? crypto.randomUUID() : null,
      owner_name: owner,
      merchant_name: null,
    },
    debit_minor: debit,
    credit_minor: credit,
    currency: "ETB",
    balance_after_minor: owner ? 0 : null,
  });

  it("adds each column from the lines and nets to zero", () => {
    const lines = [line(10_250, null, "Almaz"), line(null, 10_000, "Biruk"), line(null, 250)];
    expect(sumColumns(lines)).toEqual([{ currency: "ETB", debit: 10_250, credit: 10_250, net: 0 }]);
    expect(addsUp(lines)).toBe(true);
  });

  it("catches a journal that is off, one-sided, or empty", () => {
    expect(addsUp([line(10_250, null, "Almaz"), line(null, 10_000, "Biruk")])).toBe(false);
    expect(addsUp([line(null, 0), line(null, 0)])).toBe(false);
    expect(addsUp([])).toBe(false);
  });

  it("names accounts the way people do", () => {
    expect(accountLabel(line(1, null, "Almaz").account)).toBe("Almaz’s wallet");
    expect(accountLabel(line(1, null).account)).toBe("Fee revenue");
    expect(accountLabel({ ...line(1, null, "Abebe").account, merchant_name: "Kaldi’s" })).toBe("Kaldi’s (shop wallet)");
    expect(accountLabel({ ...line(1, null).account, code: "something_new" })).toBe("something_new");
  });

  it("shows a ledger column as plain numbers", () => {
    expect(column(123_450)).toBe("1,234.50");
    expect(column(null)).toBe("");
  });

  it("says what happened in one sentence", () => {
    const base = {
      id: "t",
      reference: "TF-1",
      status: "completed" as const,
      amount_minor: 50_000,
      fee_minor: 500,
      currency: "ETB",
      created_at: "2026-12-03T07:00:00Z",
      completed_at: null,
      note: null,
      initiator: null,
      from: { user_id: "a", display_name: "Almaz", wallet_id: "wa" },
      to: { user_id: "b", display_name: "Biruk", wallet_id: "wb" },
    };
    expect(describeTransaction({ ...base, kind: "p2p" })).toBe("Almaz sent ETB 500.00 to Biruk, with a ETB 5.00 fee.");
    expect(describeTransaction({ ...base, kind: "top_up", from: null, fee_minor: 0 })).toBe(
      "Biruk topped up ETB 500.00 from a payment provider.",
    );
  });

  it("explains mismatches", () => {
    expect(mismatchDetail({ type: "balance_cache", code: "wallet:x", cached_minor: 100, recomputed_minor: 90 })).toBe(
      "wallet:x: shows ETB 1.00, postings add up to ETB 0.90",
    );
    expect(mismatchDetail({ type: "missing_in_books", provider_ref: "sim_1", detail: "rail collection" })).toBe(
      "sim_1 · rail collection",
    );
  });

  it("keeps explorer filters in the address bar", () => {
    const f = filtersFromParams(new URLSearchParams("q=TF-7K&status=reversed&kind=gift&from=2026-12-01"));
    expect(f).toEqual({ ...EMPTY_FILTERS, q: "TF-7K", status: "reversed", from: "2026-12-01" });
    expect(filtersToParams(f).toString()).toBe("q=TF-7K&status=reversed&from=2026-12-01");
  });
});

describe("formatAgo", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  it("speaks in minutes, hours, then days", () => {
    expect(formatAgo("2026-12-03T11:59:50Z", now)).toBe("just now");
    expect(formatAgo("2026-12-03T11:55:00Z", now)).toBe("5 minutes ago");
    expect(formatAgo("2026-12-03T09:00:00Z", now)).toBe("3 hours ago");
    expect(formatAgo("2026-12-02T10:00:00Z", now)).toBe("yesterday");
  });
});
