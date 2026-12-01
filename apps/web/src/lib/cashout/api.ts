import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";

export type PayoutDestination = components["schemas"]["PayoutDestination"];
export type Withdrawal = components["schemas"]["Withdrawal"];
export type DestinationCreate = components["schemas"]["PayoutDestinationCreate"];

export async function listDestinations(): Promise<PayoutDestination[]> {
  const data = await assertOk(await api.GET("/v1/payout-destinations"));
  return data.items;
}

export async function createDestination(body: DestinationCreate): Promise<PayoutDestination> {
  return assertOk(await api.POST("/v1/payout-destinations", { body }));
}

export async function createWithdrawal(input: {
  destinationId: string;
  amountMinor: number;
  currency?: string;
  pin: string;
  expectedFeeMinor: number;
  idempotencyKey: string;
}): Promise<Withdrawal> {
  return assertOk(
    await api.POST("/v1/withdrawals", {
      params: {
        header: {
          "Idempotency-Key": input.idempotencyKey,
        },
      },
      body: {
        destination_id: input.destinationId,
        amount_minor: input.amountMinor,
        currency: input.currency ?? "ETB",
        pin: input.pin,
        expected_fee_minor: input.expectedFeeMinor,
      },
    }),
  );
}

export async function getWithdrawal(id: string): Promise<Withdrawal> {
  return assertOk(
    await api.GET("/v1/withdrawals/{id}", {
      params: { path: { id } },
    }),
  );
}
