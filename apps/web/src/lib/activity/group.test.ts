import { describe, expect, it } from "vitest";

import type { components } from "@/api/schema";

import { addisDayKey, flattenPages, groupByAddisDay } from "./group";

type HistoryItem = components["schemas"]["HistoryItem"];

function item(id: string, createdAt: string): HistoryItem {
  return {
    id,
    reference: `TF-${id}`,
    kind: "p2p",
    status: "completed",
    amount_minor: 10000,
    fee_minor: 0,
    currency: "ETB",
    created_at: createdAt,
    direction: "out",
    signed_amount_minor: -10000,
  };
}

describe("activity grouping", () => {
  it("keys days in Addis time (UTC+3)", () => {
    // 22:30 UTC is already the next calendar day in Addis.
    expect(addisDayKey("2026-11-30T22:30:00Z")).toBe("2026-12-01");
    expect(addisDayKey("2026-11-30T05:00:00Z")).toBe("2026-11-30");
  });

  it("buckets newest-first and de-dupes by id", () => {
    const groups = groupByAddisDay(
      [
        item("a", "2026-11-30T09:00:00Z"),
        item("a", "2026-11-30T09:00:00Z"),
        item("b", "2026-11-29T09:00:00Z"),
      ],
      Date.parse("2026-12-01T09:00:00Z"),
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]!.items).toHaveLength(1);
  });

  it("labels today and yesterday", () => {
    const now = Date.parse("2026-12-01T09:00:00Z");
    const groups = groupByAddisDay(
      [item("a", "2026-12-01T06:00:00Z"), item("b", "2026-11-30T06:00:00Z")],
      now,
    );
    expect(groups[0]!.label).toBe("Today");
    expect(groups[1]!.label).toBe("Yesterday");
  });

  it("flattens pages without duplicate rows", () => {
    const flat = flattenPages([
      { items: [item("a", "2026-11-30T09:00:00Z"), item("b", "2026-11-30T08:00:00Z")] },
      { items: [item("b", "2026-11-30T08:00:00Z"), item("c", "2026-11-29T08:00:00Z")] },
    ]);
    expect(flat.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});
