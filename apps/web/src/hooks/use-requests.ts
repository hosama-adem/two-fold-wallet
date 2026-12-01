"use client";

import { useQuery } from "@tanstack/react-query";

import { listMoneyRequests, type MoneyRequestList } from "@/lib/request/api";
import type { RequestBox } from "@/lib/request/query";

export const requestKeys = {
  all: ["requests"] as const,
  box: (box: RequestBox) => ["requests", box] as const,
};

export function useRequests(box: RequestBox, enabled: boolean) {
  return useQuery({
    queryKey: requestKeys.box(box),
    enabled,
    queryFn: () => listMoneyRequests(box),
  });
}

export function replaceRequest(list: MoneyRequestList | undefined, next: MoneyRequestList["items"][number]) {
  if (!list) return list;
  return {
    items: list.items.map((item) => (item.id === next.id ? next : item)),
  };
}
