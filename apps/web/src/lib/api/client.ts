"use client";

import createClient, { type Middleware } from "openapi-fetch";

import type { paths } from "@/api/schema";
import { ApiError, type Problem } from "@/lib/api/problem";
import { clearAccessToken, getAccessToken, setAccessToken } from "@/lib/api/session";

type TokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
};

let refreshInFlight: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    try {
      const res = await fetch("/v1/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        credentials: "same-origin",
      });
      if (!res.ok) {
        clearAccessToken();
        return false;
      }
      const body = (await res.json()) as TokenResponse;
      if (!body.access_token) {
        clearAccessToken();
        return false;
      }
      setAccessToken(body.access_token);
      return true;
    } catch {
      clearAccessToken();
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

const authMiddleware: Middleware = {
  async onRequest({ request }) {
    const token = getAccessToken();
    if (token) {
      request.headers.set("Authorization", `Bearer ${token}`);
    }
    return request;
  },
  async onResponse({ request, response }) {
    if (response.status !== 401) {
      return response;
    }
    // Avoid refresh loops on auth endpoints themselves.
    const url = new URL(request.url);
    if (url.pathname.startsWith("/v1/auth/")) {
      return response;
    }
    if (request.headers.get("X-Twofold-Retry") === "1") {
      return response;
    }

    const ok = await refreshAccessToken();
    if (!ok) {
      return response;
    }

    const retryHeaders = new Headers(request.headers);
    retryHeaders.set("X-Twofold-Retry", "1");
    const token = getAccessToken();
    if (token) {
      retryHeaders.set("Authorization", `Bearer ${token}`);
    }
    return fetch(new Request(request, { headers: retryHeaders }));
  },
};

export const api = createClient<paths>({
  baseUrl: "",
  credentials: "same-origin",
});

api.use(authMiddleware);

export async function assertOk<T>(
  result: { data?: T; error?: unknown; response: Response },
): Promise<T> {
  if (result.response.ok && result.data !== undefined) {
    return result.data;
  }
  const problem = (result.error ?? {
    status: result.response.status,
    title: "Error",
    detail: "Request failed",
    code: "unknown",
  }) as Problem;
  throw new ApiError(result.response.status, problem);
}
