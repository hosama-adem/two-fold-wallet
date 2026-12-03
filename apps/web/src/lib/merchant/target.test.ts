import { describe, expect, it } from "vitest";

import {
  formatMerchantCode,
  normalizeMerchantCode,
  parseMerchantTarget,
  payloadAmountMinor,
  targetBody,
} from "@/lib/merchant/target";

const PAYLOAD =
  "twofold://pay?m=018f7b2c-1a2b-7c3d-8e4f-5a6b7c8d9e0f&a=30000&c=ETB&sig=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";

describe("parseMerchantTarget", () => {
  it("keeps a scanned payload as-is for the server to verify", () => {
    expect(parseMerchantTarget(`  ${PAYLOAD}\n`)).toEqual({ kind: "payload", payload: PAYLOAD });
  });

  it("reads a typed code in any case or spacing", () => {
    expect(parseMerchantTarget("7k2m 9qxa")).toEqual({ kind: "code", code: "7K2M-9QXA" });
    expect(parseMerchantTarget("7K2M-9QXA")).toEqual({ kind: "code", code: "7K2M-9QXA" });
  });

  it("folds letters that read as digits", () => {
    expect(normalizeMerchantCode("IL2M-9QXO")).toBe("112M9QX0");
  });

  it("refuses anything that is neither", () => {
    for (const bad of ["", "   ", "7K2M9QX", "7K2M-9QXU", "https://evil.example/pay", `${PAYLOAD}${"x".repeat(600)}`]) {
      expect(parseMerchantTarget(bad)).toBeNull();
    }
  });
});

describe("payloadAmountMinor", () => {
  it("reads a fixed amount and ignores an open code", () => {
    expect(payloadAmountMinor(PAYLOAD)).toBe(30000);
    expect(payloadAmountMinor(PAYLOAD.replace("&a=30000", ""))).toBeNull();
    expect(payloadAmountMinor(PAYLOAD.replace("a=30000", "a=0300"))).toBeNull();
  });
});

describe("targetBody", () => {
  it("sends exactly one of payload or code", () => {
    expect(targetBody({ kind: "code", code: "7K2M-9QXA" })).toEqual({ code: "7K2M-9QXA" });
    expect(targetBody({ kind: "payload", payload: PAYLOAD })).toEqual({ payload: PAYLOAD });
  });

  it("formats codes with a dash", () => {
    expect(formatMerchantCode("7K2M9QXA")).toBe("7K2M-9QXA");
  });
});
