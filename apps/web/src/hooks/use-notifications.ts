"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listNotifications, markNotificationRead } from "@/lib/notifications/api";

export const noticeKeys = {
  all: ["notifications"] as const,
};

export function useNotifications(enabled: boolean) {
  return useQuery({
    queryKey: noticeKeys.all,
    queryFn: () => listNotifications(),
    enabled,
    staleTime: 15_000,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: noticeKeys.all });
    },
  });
}
