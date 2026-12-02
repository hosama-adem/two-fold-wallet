import type { components } from "@/api/schema";
import { api, assertOk } from "@/lib/api/client";
import { ApiError, type Problem } from "@/lib/api/problem";

export type SessionView = components["schemas"]["SessionView"];

export async function changePin(oldPin: string, pin: string): Promise<void> {
  await assertOk(
    await api.PUT("/v1/me/pin", {
      body: { old_pin: oldPin, pin },
    }),
  );
}

export async function listSessions(): Promise<SessionView[]> {
  const data = await assertOk(await api.GET("/v1/me/sessions"));
  return data.sessions ?? [];
}

/** 204 has no body, so assertOk would treat a success as a failure. */
export async function revokeSession(id: string): Promise<void> {
  const result = await api.DELETE("/v1/me/sessions/{id}", {
    params: { path: { id } },
  });
  if (result.response.ok) return;
  const problem = (result.error ?? {
    status: result.response.status,
    title: "Error",
    detail: "Request failed",
    code: "unknown",
  }) as Problem;
  throw new ApiError(result.response.status, problem);
}
