import { cookies } from "next/headers";

import { apiBaseUrl, REFRESH_COOKIE, REFRESH_COOKIE_MAX_AGE } from "@/lib/api/env";
import { readProblem } from "@/lib/api/problem";

type TokenBody = {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
};

type ForwardInit = {
  method?: string;
  headers?: HeadersInit;
  body?: string;
  injectRefresh?: boolean;
};

export async function forwardToApi(path: string, init: ForwardInit = {}): Promise<Response> {
  const url = `${apiBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  headers.delete("host");

  let body = init.body;
  if (init.injectRefresh && typeof body === "string") {
    const cookieStore = await cookies();
    const refresh = cookieStore.get(REFRESH_COOKIE)?.value;
    if (refresh) {
      try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (!parsed.refresh_token) {
          parsed.refresh_token = refresh;
          body = JSON.stringify(parsed);
        }
      } catch {
        body = JSON.stringify({ refresh_token: refresh });
      }
    }
  }

  const requestInit: RequestInit = {
    method: init.method ?? "GET",
    headers,
    cache: "no-store",
  };
  if (body !== undefined) {
    requestInit.body = body;
  }

  return fetch(url, requestInit);
}

export async function jsonFromUpstream(res: Response): Promise<{
  status: number;
  body: unknown;
  setRefresh?: string;
  clearRefresh?: boolean;
}> {
  const status = res.status;
  if (status === 204) {
    return { status, body: null };
  }

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = { detail: text };
    }
  }

  if (!res.ok) {
    const problem =
      body && typeof body === "object"
        ? (body as Awaited<ReturnType<typeof readProblem>>)
        : await readProblem(new Response(text, { status }));
    return { status, body: problem };
  }

  if (body && typeof body === "object" && body !== null && "refresh_token" in body) {
    const tokens = body as TokenBody;
    const refresh = tokens.refresh_token;
    const rest: TokenBody = { ...tokens };
    delete rest.refresh_token;
    if (typeof refresh === "string" && refresh.length > 0) {
      return { status, body: rest, setRefresh: refresh };
    }
    return { status, body: rest };
  }

  return { status, body };
}

export function refreshCookieOptions(maxAge = REFRESH_COOKIE_MAX_AGE) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}
