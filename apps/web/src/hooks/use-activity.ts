"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import { fetchHistoryPage, type HistoryList } from "@/lib/activity/api";
import type { ActivityFilters } from "@/lib/activity/filters";

export function activityKey(filters: ActivityFilters) {
  return ["activity", filters.kind, filters.status, filters.from, filters.to] as const;
}

export function useActivity(filters: ActivityFilters, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: activityKey(filters),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchHistoryPage({ filters, cursor: pageParam }),
    getNextPageParam: (lastPage: HistoryList) => lastPage.next_cursor || undefined,
  });
}
