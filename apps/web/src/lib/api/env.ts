/** Upstream Go API. Server-only — never expose to the browser. */
export function apiBaseUrl(): string {
  return (process.env.API_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
}

export const REFRESH_COOKIE = "twofold_refresh";
export const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
