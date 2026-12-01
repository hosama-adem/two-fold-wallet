import type { components } from "@/api/schema";

import { api, assertOk } from "@/lib/api/client";
import { ApiError, readProblem } from "@/lib/api/problem";
import { getAccessToken } from "@/lib/api/session";
import { toQueryParams, type ActivityFilters } from "@/lib/activity/filters";

export type HistoryList = components["schemas"]["HistoryList"];

export const PAGE_SIZE = 25;

export async function fetchHistoryPage(input: {
  filters: ActivityFilters;
  cursor?: string | undefined;
}): Promise<HistoryList> {
  const query: Record<string, string | number> = {
    limit: PAGE_SIZE,
    ...toQueryParams(input.filters),
  };
  if (input.cursor) query.cursor = input.cursor;

  return assertOk(
    await api.GET("/v1/transactions", {
      params: { query },
    }),
  );
}

/**
 * Download the CSV statement for the active filter window.
 * Goes through the BFF (which passes non-JSON straight through) so the
 * httpOnly refresh cookie and in-memory access token both apply.
 */
export async function downloadStatementCsv(filters: ActivityFilters): Promise<void> {
  const params = new URLSearchParams();
  const q = toQueryParams(filters);
  if (q.from) params.set("from", q.from);
  if (q.to) params.set("to", q.to);
  const qs = params.toString();

  const token = getAccessToken();
  const res = await fetch(`/v1/transactions/export.csv${qs ? `?${qs}` : ""}`, {
    method: "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: "same-origin",
  });

  if (!res.ok) {
    throw new ApiError(res.status, await readProblem(res));
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = statementFilename(filters);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function statementFilename(filters: ActivityFilters): string {
  const parts = ["twofold-statement"];
  if (filters.from) parts.push(filters.from);
  if (filters.to) parts.push(filters.to);
  return `${parts.join("_")}.csv`;
}
