import type { components } from "@/api/schema";
import { api, assertOk } from "@/lib/api/client";

export type Notice = components["schemas"]["Notification"];

export async function listNotifications(limit = 50): Promise<{
  items: Notice[];
  unread_count: number;
}> {
  const data = await assertOk(
    await api.GET("/v1/notifications", { params: { query: { limit } } }),
  );
  return { items: data.items ?? [], unread_count: data.unread_count };
}

export async function markNotificationRead(id: string): Promise<Notice> {
  return assertOk(
    await api.POST("/v1/notifications/{id}/read", { params: { path: { id } } }),
  );
}
