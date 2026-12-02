import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";
import { ApiError } from "@/lib/api/problem";
import { targetBody, type MerchantTarget } from "@/lib/merchant/target";

export type MerchantProfile = components["schemas"]["MerchantProfile"];
export type MerchantCategory = components["schemas"]["MerchantCategory"];
export type MerchantQR = components["schemas"]["MerchantQR"];
export type MerchantPaymentPreview = components["schemas"]["MerchantPaymentPreview"];
export type MerchantPaymentResult = components["schemas"]["MerchantPaymentResult"];

export const MERCHANT_CATEGORIES: { value: MerchantCategory; label: string }[] = [
  { value: "food_drink", label: "Food & drink" },
  { value: "grocery", label: "Grocery" },
  { value: "retail", label: "Retail" },
  { value: "services", label: "Services" },
  { value: "transport", label: "Transport" },
  { value: "other", label: "Other" },
];

export async function createMerchant(input: {
  displayName: string;
  category: MerchantCategory;
}): Promise<MerchantProfile> {
  return assertOk(
    await api.POST("/v1/merchants", {
      body: { display_name: input.displayName, category: input.category },
    }),
  );
}

export async function getMerchantQR(amountMinor?: number): Promise<MerchantQR> {
  return assertOk(
    await api.GET("/v1/merchants/me/qr", {
      params: { query: amountMinor ? { amount_minor: amountMinor } : {} },
    }),
  );
}

export async function previewMerchantPayment(
  target: MerchantTarget,
  amountMinor?: number,
): Promise<MerchantPaymentPreview> {
  return assertOk(
    await api.POST("/v1/merchant-payments/preview", {
      body: { ...targetBody(target), ...(amountMinor ? { amount_minor: amountMinor } : {}) },
    }),
  );
}

export type PayMerchantInput = {
  target: MerchantTarget;
  amountMinor: number;
  pin: string;
  idempotencyKey: string;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pays one attempt. A 409 still-in-progress waits and retries the same key,
 * which replays the first payment instead of charging twice.
 */
export async function payMerchant(input: PayMerchantInput, attempt = 0): Promise<MerchantPaymentResult> {
  try {
    return await assertOk(
      await api.POST("/v1/merchant-payments", {
        params: { header: { "Idempotency-Key": input.idempotencyKey } },
        body: {
          ...targetBody(input.target),
          amount_minor: input.amountMinor,
          pin: input.pin,
        },
      }),
    );
  } catch (err) {
    if (err instanceof ApiError && err.code === "request_in_progress" && attempt < 2) {
      await sleep(1100);
      return payMerchant(input, attempt + 1);
    }
    throw err;
  }
}
