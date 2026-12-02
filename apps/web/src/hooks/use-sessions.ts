"use client";

import { useQuery } from "@tanstack/react-query";

import { listSessions } from "@/lib/profile/api";

export const sessionKeys = {
  all: ["sessions"] as const,
};

export function useSessions(enabled: boolean) {
  return useQuery({
    queryKey: sessionKeys.all,
    queryFn: listSessions,
    enabled,
  });
}
