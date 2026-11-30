"use client";

import { useQuery } from "@tanstack/react-query";

import { api, assertOk } from "@/lib/api/client";

export const homeKeys = {
  wallets: ["wallets"] as const,
  me: ["me"] as const,
  recentTxns: ["transactions", "recent", 5] as const,
};

export function useWallets(enabled: boolean) {
  return useQuery({
    queryKey: homeKeys.wallets,
    enabled,
    queryFn: async () => assertOk(await api.GET("/v1/wallets")),
  });
}

export function useMe(enabled: boolean) {
  return useQuery({
    queryKey: homeKeys.me,
    enabled,
    queryFn: async () => assertOk(await api.GET("/v1/me")),
  });
}

export function useRecentTransactions(enabled: boolean) {
  return useQuery({
    queryKey: homeKeys.recentTxns,
    enabled,
    queryFn: async () =>
      assertOk(
        await api.GET("/v1/transactions", {
          params: { query: { limit: 5 } },
        }),
      ),
  });
}
