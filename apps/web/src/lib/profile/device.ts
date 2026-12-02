/** A short name for a session's user agent. The raw string stays as a fallback. */
export function deviceLabel(userAgent: string | null | undefined): string {
  const raw = (userAgent ?? "").trim();
  if (!raw) return "Another device";
  if (/iphone|ipad|ios/i.test(raw)) return "iPhone";
  if (/android/i.test(raw)) return "Android";
  if (/edg\//i.test(raw)) return "Edge";
  if (/firefox/i.test(raw)) return "Firefox";
  if (/chrome|crios/i.test(raw)) return "Chrome";
  if (/safari/i.test(raw)) return "Safari";
  return raw.length > 42 ? `${raw.slice(0, 42)}…` : raw;
}
