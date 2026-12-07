/** Upstream Go API. Server-only — never expose to the browser. */
export function apiBaseUrl(): string {
  return (process.env.API_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
}

/**
 * ASVS 3.4.4: a __Host- cookie must be Secure, Path=/, and have no Domain.
 * Browsers drop that cookie on http://localhost, so the prefix is production-only.
 */
export function staffCookieName(nodeEnv: string | undefined = process.env.NODE_ENV): string {
  return nodeEnv === "production" ? "__Host-twofold_staff" : "twofold_staff";
}

/** The staff access token lives only in this httpOnly cookie. */
export const STAFF_COOKIE = staffCookieName();

export function staffCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge,
  };
}
