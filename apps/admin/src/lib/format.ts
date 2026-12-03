const MONEY = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** ETB from minor units, always with cents: "ETB 1,234.50". */
export function formatETB(minor: number): string {
  const sign = minor < 0 ? "−" : "";
  return `${sign}ETB ${MONEY.format(Math.abs(minor) / 100)}`;
}

/** ETB for limits, which are whole birr: "ETB 25,000". */
export function formatLimit(minor: number): string {
  return `ETB ${WHOLE.format(Math.round(minor / 100))}`;
}

/** +251911223344 → "+251 91 122 3344". Anything else is left alone. */
export function formatPhone(e164: string): string {
  const m = /^\+251(\d{2})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+251 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return DATE_TIME.format(new Date(iso));
}

/** Matches the customer app's names for each tier. */
export function tierName(tier: number): string {
  if (tier <= 0) return "Starter";
  if (tier === 1) return "Verified";
  return "Business";
}

export function tierLabel(tier: number): string {
  return `Tier ${tier} · ${tierName(tier)}`;
}

const AGO = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "3 minutes ago", "yesterday", "5 days ago". */
export function formatAgo(iso: string, now: Date = new Date()): string {
  const seconds = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return "just now";
  if (abs < 3600) return AGO.format(Math.round(seconds / 60), "minute");
  if (abs < 86_400) return AGO.format(Math.round(seconds / 3600), "hour");
  return AGO.format(Math.round(seconds / 86_400), "day");
}

/** The last four of an id, for telling wallets apart out loud. */
export function shortId(id: string): string {
  return id.replace(/-/g, "").slice(-4).toUpperCase();
}
