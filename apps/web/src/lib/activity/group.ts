/**
 * Group history items by calendar day in Africa/Addis_Ababa, newest first.
 * The server already sorts newest-first; we keep that order and only bucket.
 */

import type { components } from "@/api/schema";

type HistoryItem = components["schemas"]["HistoryItem"];

export type DayGroup = {
  key: string;
  label: string;
  items: HistoryItem[];
};

const ADDIS = "Africa/Addis_Ababa";

const keyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: ADDIS,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const labelFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: ADDIS,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** YYYY-MM-DD in Addis time for an ISO instant. */
export function addisDayKey(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "unknown";
  return keyFormatter.format(new Date(time));
}

function labelFor(iso: string, now: number): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "Earlier";
  const key = addisDayKey(iso);
  if (key === addisDayKey(new Date(now).toISOString())) return "Today";
  const yesterday = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  if (key === addisDayKey(yesterday)) return "Yesterday";
  return labelFormatter.format(new Date(time));
}

/**
 * Bucket items into day groups, preserving input order (newest first).
 * De-dupes by id so an overlapping page never renders a row twice.
 */
export function groupByAddisDay(items: HistoryItem[], now = Date.now()): DayGroup[] {
  const groups: DayGroup[] = [];
  const byKey = new Map<string, DayGroup>();
  const seen = new Set<string>();

  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);

    const key = addisDayKey(item.created_at);
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: labelFor(item.created_at, now), items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return groups;
}

/** Flatten infinite-query pages into one de-duplicated list. */
export function flattenPages(pages: { items: HistoryItem[] }[]): HistoryItem[] {
  const seen = new Set<string>();
  const out: HistoryItem[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}
