import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";

export type KYCSubmission = components["schemas"]["KYCSubmission"];

export async function submitKYC(input: {
  targetTier: 1 | 2;
  data: Record<string, string>;
  documentKeys: string[];
}): Promise<KYCSubmission> {
  return assertOk(
    await api.POST("/v1/kyc/submissions", {
      body: {
        target_tier: input.targetTier,
        data: input.data,
        document_keys: input.documentKeys,
      },
    }),
  );
}
