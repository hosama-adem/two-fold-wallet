import { NextResponse, type NextRequest } from "next/server";

import { STAFF_COOKIE } from "@/lib/server/env";
import { applyDocumentHeaders, contentSecurityPolicy, newNonce } from "@/lib/security/headers";

// Convenience only: the API refuses every console route without a valid staff
// session. This just saves a signed-out visitor a flash of the shell.
// The CSP nonce rides on the same response, including the redirect to /login.
export function middleware(req: NextRequest) {
  const nonce = newNonce();
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV);
  const signedIn = Boolean(req.cookies.get(STAFF_COOKIE)?.value);
  const { pathname } = req.nextUrl;

  if (!signedIn && pathname !== "/login") {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    const redirect = NextResponse.redirect(url);
    applyDocumentHeaders(redirect.headers, { app: "admin", nonce });
    return redirect;
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  applyDocumentHeaders(response.headers, { app: "admin", nonce });
  return response;
}

export const config = {
  matcher: ["/((?!api|admin/v1|_next|favicon.ico|.*\\.).*)"],
};
