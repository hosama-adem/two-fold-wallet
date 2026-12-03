import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { sessionFromBody } from "@/lib/session-body";
import { apiBaseUrl, STAFF_COOKIE, staffCookieOptions } from "@/lib/server/env";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

const SIGN_IN_PATHS = new Set(["auth/totp/enrol", "auth/totp/verify"]);

function problem(status: number, code: string, detail: string) {
  return NextResponse.json(
    { type: `https://twofold.dev/errors/${code}`, title: "Forbidden", status, code, detail },
    { status, headers: { "Content-Type": "application/problem+json", "Cache-Control": "no-store" } },
  );
}

async function handle(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const joined = path.join("/");

  // Writes must come from this console's own pages.
  const origin = req.headers.get("origin");
  if (req.method !== "GET" && req.method !== "HEAD" && origin && origin !== req.nextUrl.origin) {
    return problem(403, "cross_origin", "Requests must come from the console itself.");
  }

  const jar = await cookies();
  const headers = new Headers();
  // The browser never holds the staff token; anything it sends is ignored.
  const token = jar.get(STAFF_COOKIE)?.value;
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) headers.set("X-Forwarded-For", forwardedFor);
  const ua = req.headers.get("user-agent");
  if (ua) headers.set("User-Agent", ua);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const init: RequestInit = { method: req.method, headers, cache: "no-store" };
  if (hasBody) init.body = await req.text();

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBaseUrl()}/admin/v1/${joined}${req.nextUrl.search}`, init);
  } catch {
    return problem(502, "api_unavailable", "The Twofold API is not reachable.");
  }

  const text = upstream.status === 204 ? "" : await upstream.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = { detail: text };
    }
  }

  let cookie: { value: string; maxAge: number } | null = null;
  if (upstream.ok && SIGN_IN_PATHS.has(joined)) {
    const session = sessionFromBody(body);
    if (session) {
      cookie = { value: session.accessToken, maxAge: session.expiresIn };
      body = session.publicBody;
    }
  }

  const res =
    upstream.status === 204
      ? new NextResponse(null, { status: 204 })
      : NextResponse.json(body, { status: upstream.status });
  const upstreamType = upstream.headers.get("content-type");
  if (upstreamType && upstream.status !== 204) res.headers.set("Content-Type", upstreamType);
  res.headers.set("Cache-Control", "no-store");

  if (cookie) {
    res.cookies.set(STAFF_COOKIE, cookie.value, staffCookieOptions(cookie.maxAge));
  } else if (joined === "auth/logout" || (upstream.status === 401 && token)) {
    res.cookies.set(STAFF_COOKIE, "", staffCookieOptions(0));
  }
  return res;
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
