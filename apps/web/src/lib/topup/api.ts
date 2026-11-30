import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";

export type TopUp = components["schemas"]["TopUp"];
export type TopUpCreateResult = components["schemas"]["TopUpCreateResult"];
export type TopUpProvider = components["schemas"]["TopUpCreateRequest"]["provider"];

export async function createTopUp(input: {
  provider: TopUpProvider;
  amountMinor: number;
  currency?: string;
  idempotencyKey: string;
}): Promise<TopUpCreateResult> {
  return assertOk(
    await api.POST("/v1/topups", {
      params: {
        header: {
          "Idempotency-Key": input.idempotencyKey,
        },
      },
      body: {
        provider: input.provider,
        amount_minor: input.amountMinor,
        currency: input.currency ?? "ETB",
      },
    }),
  );
}

export async function getTopUp(id: string): Promise<TopUp> {
  return assertOk(
    await api.GET("/v1/topups/{id}", {
      params: { path: { id } },
    }),
  );
}
