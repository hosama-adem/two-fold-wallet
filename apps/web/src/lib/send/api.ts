import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";
import { ApiError } from "@/lib/api/problem";

export type Recipient = components["schemas"]["Recipient"];
export type TransferPreview = components["schemas"]["TransferPreview"];
export type TransferResult = components["schemas"]["TransferResult"];

export async function lookupRecipient(q: string): Promise<Recipient> {
  return assertOk(
    await api.GET("/v1/recipients/lookup", {
      params: { query: { q } },
    }),
  );
}

export async function previewTransfer(input: {
  recipient: string;
  amountMinor: number;
  currency?: string;
}): Promise<TransferPreview> {
  return assertOk(
    await api.POST("/v1/transfers/preview", {
      body: {
        recipient: input.recipient,
        amount_minor: input.amountMinor,
        currency: input.currency ?? "ETB",
      },
    }),
  );
}

export type CreateTransferInput = {
  recipient: string;
  amountMinor: number;
  currency?: string;
  pin: string;
  note?: string;
  expectedFeeMinor: number;
  idempotencyKey: string;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Posts one attempt. A 409 still-in-progress waits and retries the same key,
 * which replays the first result instead of opening a second transfer.
 */
export async function createTransfer(
  input: CreateTransferInput,
  attempt = 0,
): Promise<TransferResult> {
  try {
    return await assertOk(
      await api.POST("/v1/transfers", {
        params: {
          header: {
            "Idempotency-Key": input.idempotencyKey,
          },
        },
        body: {
          recipient: input.recipient,
          amount_minor: input.amountMinor,
          currency: input.currency ?? "ETB",
          pin: input.pin,
          expected_fee_minor: input.expectedFeeMinor,
          ...(input.note ? { note: input.note } : {}),
        },
      }),
    );
  } catch (err) {
    if (err instanceof ApiError && err.code === "request_in_progress" && attempt < 2) {
      await sleep(1100);
      return createTransfer(input, attempt + 1);
    }
    throw err;
  }
}
