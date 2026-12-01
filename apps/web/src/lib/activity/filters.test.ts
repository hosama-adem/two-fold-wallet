import { describe, expect, it } from "vitest";

import {
  buildActivityHref,
  exclusiveDayEnd,
  hasActiveFilters,
  parseActivityFilters,
  toQueryParams,
} from "./filters";

describe("activity filters", () => {
  it("round-trips kind, status, and dates through the URL", () => {
    const href = buildActivityHref({
      kind: "p2p",
      status: "completed",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(parseActivityFilters(href.slice("/activity".length))).toEqual({
      kind: "p2p",
      status: "completed",
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("drops values the API does not understand", () => {
    const filters = parseActivityFilters("kind=wire&status=unknown&from=nope&to=2026-13-40");
    expect(filters).toEqual({ kind: "", status: "", from: "", to: "" });
    expect(hasActiveFilters(filters)).toBe(false);
  });

  it("makes `to` an exclusive next-day bound so the chosen day is included", () => {
    expect(exclusiveDayEnd("2026-11-30")).toBe("2026-12-01T00:00:00Z");
    expect(toQueryParams({ kind: "", status: "", from: "2026-11-01", to: "2026-11-01" })).toEqual({
      from: "2026-11-01T00:00:00Z",
      to: "2026-11-02T00:00:00Z",
    });
  });

  it("omits empty params from the query", () => {
    expect(toQueryParams({ kind: "top_up", status: "", from: "", to: "" })).toEqual({
      kind: "top_up",
    });
  });
});
