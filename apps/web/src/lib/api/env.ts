/** Upstream Go API. Server-only — never expose to the browser. */
export function apiBaseUrl(): string {
  return (process.env.API_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
}

/**
 * ASVS 3.4.4: a __Host- cookie must be Secure, Path=/, and have no Domain.
 * Browsers drop that cookie on http://localhost, so the prefix is production-only.
 */
export function refreshCookieName(nodeEnv: string | undefined = process.env.NODE_ENV): string {
  return nodeEnv === "production" ? "__Host-twofold_refresh" : "twofold_refresh";
}

export const REFRESH_COOKIE = refreshCookieName();
export const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
