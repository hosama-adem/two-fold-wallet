import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";
import { ApiError } from "@/lib/api/problem";

export type MoneyRequest = components["schemas"]["MoneyRequest"];
export type MoneyRequestList = components["schemas"]["MoneyRequestList"];
export type MoneyRequestPayResult = components["schemas"]["MoneyRequestPayResult"];

export async function listMoneyRequests(box: "incoming" | "outgoing"): Promise<MoneyRequestList> {
  return assertOk(
    await api.GET("/v1/requests", {
      params: { query: { box } },
    }),
  );
}

export async function createMoneyRequest(input: {
  payer: string;
  amountMinor: number;
  note?: string;
}): Promise<MoneyRequest> {
  return assertOk(
    await api.POST("/v1/requests", {
      body: {
        payer: input.payer,
        amount_minor: input.amountMinor,
        currency: "ETB",
        ...(input.note ? { note: input.note } : {}),
      },
    }),
  );
}

export type PayMoneyRequestInput = {
  id: string;
  pin: string;
  expectedFeeMinor: number;
  idempotencyKey: string;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pays one attempt. A 409 still-in-progress waits and retries the same key,
 * which replays the first payment instead of charging twice.
 */
export async function payMoneyRequest(
  input: PayMoneyRequestInput,
  attempt = 0,
): Promise<MoneyRequestPayResult> {
  try {
    return await assertOk(
      await api.POST("/v1/requests/{id}/pay", {
        params: {
          path: { id: input.id },
          header: { "Idempotency-Key": input.idempotencyKey },
        },
        body: {
          pin: input.pin,
          expected_fee_minor: input.expectedFeeMinor,
        },
      }),
    );
  } catch (err) {
    if (err instanceof ApiError && err.code === "request_in_progress" && attempt < 2) {
      await sleep(1100);
      return payMoneyRequest(input, attempt + 1);
    }
    throw err;
  }
}

export async function declineMoneyRequest(id: string): Promise<MoneyRequest> {
  return assertOk(
    await api.POST("/v1/requests/{id}/decline", {
      params: { path: { id } },
    }),
  );
}

export async function cancelMoneyRequest(id: string): Promise<MoneyRequest> {
  return assertOk(
    await api.POST("/v1/requests/{id}/cancel", {
      params: { path: { id } },
    }),
  );
}
