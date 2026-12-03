import { NextResponse, type NextRequest } from "next/server";

import { STAFF_COOKIE } from "@/lib/server/env";

// Convenience only: the API refuses every console route without a valid staff
// session. This just saves a signed-out visitor a flash of the shell.
export function middleware(req: NextRequest) {
  const signedIn = Boolean(req.cookies.get(STAFF_COOKIE)?.value);
  const { pathname } = req.nextUrl;
  if (!signedIn && pathname !== "/login") {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|admin/v1|_next|favicon.ico|.*\\.).*)"],
};
