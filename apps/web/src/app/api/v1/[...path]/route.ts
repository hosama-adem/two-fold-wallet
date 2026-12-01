import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { REFRESH_COOKIE } from "@/lib/api/env";
import { forwardToApi, jsonFromUpstream, refreshCookieOptions } from "@/lib/api/upstream";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const joined = path.join("/");
  const upstreamPath = `/v1/${joined}${req.nextUrl.search}`;

  const injectRefresh =
    joined === "auth/refresh" || joined === "auth/logout";

  const headers = new Headers();
  const auth = req.headers.get("authorization");
  if (auth) headers.set("Authorization", auth);
  const idem = req.headers.get("idempotency-key");
  if (idem) headers.set("Idempotency-Key", idem);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const rawBody = hasBody ? await req.text() : undefined;

  const upstream = await forwardToApi(upstreamPath, {
    method: req.method,
    headers,
    ...(rawBody !== undefined ? { body: rawBody } : {}),
    injectRefresh,
  });

  // Non-JSON successes (CSV export) pass straight through with their headers.
  const upstreamType = upstream.headers.get("content-type") ?? "";
  if (upstream.ok && !upstreamType.includes("application/json")) {
    const passthrough = new NextResponse(upstream.body, { status: upstream.status });
    passthrough.headers.set("Content-Type", upstreamType || "application/octet-stream");
    const disposition = upstream.headers.get("content-disposition");
    if (disposition) passthrough.headers.set("Content-Disposition", disposition);
    return passthrough;
  }

  const result = await jsonFromUpstream(upstream);
  const res = NextResponse.json(result.body ?? null, { status: result.status });

  if (result.setRefresh) {
    res.cookies.set(REFRESH_COOKIE, result.setRefresh, refreshCookieOptions());
  }
  if (joined === "auth/logout" && result.status < 400) {
    res.cookies.set(REFRESH_COOKIE, "", refreshCookieOptions(0));
  }
  // Clear stale cookie when refresh fails hard.
  if (joined === "auth/refresh" && result.status === 401) {
    const jar = await cookies();
    if (jar.get(REFRESH_COOKIE)) {
      res.cookies.set(REFRESH_COOKIE, "", refreshCookieOptions(0));
    }
  }

  return res;
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
