import { describe, expect, it } from "vitest";

import { createAttemptSession, memoryAttemptStore, type AttemptFingerprint } from "./attempt";

const KEY_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY_B = "bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb";
const KEY_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const lunch: AttemptFingerprint = {
  recipient: "@ada",
  amountMinor: 5000,
  feeMinor: 0,
  note: "lunch",
};

describe("idempotency attempt", () => {
  it("returns the same key for the same attempt and a new key when the quote changes", () => {
    const ids = [KEY_A, KEY_B, KEY_C];
    let n = 0;
    const session = createAttemptSession(memoryAttemptStore(), () => ids[n++]!);

    expect(session.ensure(lunch)).toBe(KEY_A);
    expect(session.ensure(lunch)).toBe(KEY_A);
    expect(n).toBe(1);

    expect(session.ensure({ ...lunch, feeMinor: 50 })).toBe(KEY_B);
    expect(n).toBe(2);
  });

  it("rotates after a body change such as a new PIN", () => {
    const ids = [KEY_A, KEY_B];
    let n = 0;
    const session = createAttemptSession(memoryAttemptStore(), () => ids[n++]!);

    expect(session.ensure(lunch)).toBe(KEY_A);
    expect(session.rotate(lunch)).toBe(KEY_B);
    expect(session.ensure(lunch)).toBe(KEY_B);
  });

  it("ignores a stored value that is not a UUID v4", () => {
    const store = memoryAttemptStore({
      "twofold.send.attempt.v1": JSON.stringify({ fingerprint: "[]", key: "not-a-uuid" }),
    });
    const session = createAttemptSession(store, () => KEY_A);
    expect(session.ensure(lunch)).toBe(KEY_A);
  });
});
