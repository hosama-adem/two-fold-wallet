"use client";

import createClient from "openapi-fetch";

import type { components, paths } from "@/api/schema";
import { ApiError, type Problem } from "@/lib/problem";
import type { StaffListItem, StaffProfile } from "@/lib/roles";

export type LoginStep = components["schemas"]["StaffLoginStep"];

/** What the browser sees of a session: the token stays in the httpOnly cookie. */
export type SignedIn = { expires_in: number; staff: StaffProfile };

const api = createClient<paths>({ baseUrl: "", credentials: "same-origin" });

async function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): Promise<T> {
  if (result.response.ok && result.data !== undefined) return result.data;
  const problem = (result.error ?? {
    status: result.response.status,
    title: "Error",
    detail: "Request failed",
    code: "unknown",
  }) as Problem;
  throw new ApiError(result.response.status, problem);
}

export async function login(email: string, password: string): Promise<LoginStep> {
  return unwrap(await api.POST("/admin/v1/auth/login", { body: { email, password } }));
}

export async function enrolTotp(challengeToken: string, code: string): Promise<SignedIn> {
  const data = await unwrap(
    await api.POST("/admin/v1/auth/totp/enrol", { body: { challenge_token: challengeToken, code } }),
  );
  return data as unknown as SignedIn;
}

export async function verifyTotp(challengeToken: string, code: string): Promise<SignedIn> {
  const data = await unwrap(
    await api.POST("/admin/v1/auth/totp/verify", { body: { challenge_token: challengeToken, code } }),
  );
  return data as unknown as SignedIn;
}

export async function getMe(): Promise<StaffProfile> {
  return unwrap(await api.GET("/admin/v1/auth/me"));
}

export async function logout(): Promise<void> {
  const { response } = await api.POST("/admin/v1/auth/logout");
  if (!response.ok && response.status !== 401) {
    throw new ApiError(response.status, { code: "logout_failed", detail: "Could not sign out." });
  }
}

export async function listStaff(): Promise<StaffListItem[]> {
  const data = await unwrap(await api.GET("/admin/v1/staff"));
  return data.items;
}
