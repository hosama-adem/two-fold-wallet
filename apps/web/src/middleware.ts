import { NextResponse, type NextRequest } from "next/server";

import { applyDocumentHeaders, contentSecurityPolicy, newNonce } from "@/lib/security/headers";

// Document CSP is per request so the nonce matches the scripts Next emits.
// Static assets pick up HSTS and nosniff from next.config headers instead.
export function middleware(request: NextRequest) {
  const nonce = newNonce();
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  applyDocumentHeaders(response.headers, { app: "web", nonce });
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
