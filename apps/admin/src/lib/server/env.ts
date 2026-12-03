/** Upstream Go API. Server-only — never expose to the browser. */
export function apiBaseUrl(): string {
  return (process.env.API_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
}

/** The staff access token lives only in this httpOnly cookie. */
export const STAFF_COOKIE = "twofold_staff";

export function staffCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge,
  };
}
