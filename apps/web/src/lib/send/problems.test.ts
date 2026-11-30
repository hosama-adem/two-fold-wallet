import { describe, expect, it } from "vitest";

import { describeSendProblem, isInlinePinProblem } from "./problems";

const CODES = [
  "not_found",
  "insufficient_funds",
  "self_transfer",
  "wallet_frozen",
  "fee_changed",
  "limit_exceeded",
  "invalid_pin",
  "pin_locked",
  "pin_not_set",
  "request_in_progress",
  "idempotency_key_reused",
  "validation_failed",
  "unauthorized",
  "network",
] as const;

describe("send problem screens", () => {
  it("gives every problem code a title, a reason, and a next step", () => {
    for (const code of CODES) {
      const view = describeSendProblem({ code, detail: "from the server" });
      expect(view.title.length).toBeGreaterThan(0);
      expect(view.body.length).toBeGreaterThan(0);
      expect(view.actionLabel.length).toBeGreaterThan(0);
      expect(view.code).toBe(code);
    }
  });

  it("speaks limit room in birr, not raw minor units", () => {
    const view = describeSendProblem({
      code: "limit_exceeded",
      limit: "daily",
      remaining_minor: 25000,
      detail: "over the daily cap",
    });
    expect(view.title).toBe("Over your limit");
    expect(view.body).toBe("You can still send ETB 250.00 today.");
    expect(view.action).toBe("amount");
  });

  it("counts PIN tries and keeps that recovery inside the sheet", () => {
    const view = describeSendProblem({
      code: "invalid_pin",
      tries_remaining: 2,
      detail: "Invalid PIN. 2 tries remaining.",
    });
    expect(view.body).toBe("That PIN is wrong. 2 tries left.");
    expect(isInlinePinProblem("invalid_pin")).toBe(true);
    expect(isInlinePinProblem("pin_locked")).toBe(false);
  });

  it("tells a dropped response that a retry will not send twice", () => {
    const view = describeSendProblem({ code: "network" });
    expect(view.action).toBe("retry");
    expect(view.body).toMatch(/same attempt/i);
  });
});
