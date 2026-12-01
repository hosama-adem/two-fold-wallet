"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  ACTIVITY_KINDS,
  ACTIVITY_STATUSES,
  KIND_LABEL,
  STATUS_LABEL,
  hasActiveFilters,
  type ActivityFilters,
} from "@/lib/activity/filters";

type ActivityFiltersBarProps = {
  filters: ActivityFilters;
  onChange: (patch: Partial<ActivityFilters>) => void;
  onClear: () => void;
};

export function ActivityFiltersBar({ filters, onChange, onClear }: ActivityFiltersBarProps) {
  const active = hasActiveFilters(filters);

  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface px-4 py-4" aria-label="Filters">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="filter-kind">Kind</Label>
          <select
            id="filter-kind"
            value={filters.kind}
            onChange={(event) => onChange({ kind: event.target.value as ActivityFilters["kind"] })}
            className="flex h-10 w-full rounded-md border border-line bg-surface px-2 text-caption text-ink"
          >
            <option value="">All kinds</option>
            {ACTIVITY_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABEL[kind]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="filter-status">Status</Label>
          <select
            id="filter-status"
            value={filters.status}
            onChange={(event) =>
              onChange({ status: event.target.value as ActivityFilters["status"] })
            }
            className="flex h-10 w-full rounded-md border border-line bg-surface px-2 text-caption text-ink"
          >
            <option value="">Any status</option>
            {ACTIVITY_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="filter-from">From</Label>
          <input
            id="filter-from"
            type="date"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(event) => onChange({ from: event.target.value })}
            className="flex h-10 w-full rounded-md border border-line bg-surface px-2 text-caption text-ink"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="filter-to">To</Label>
          <input
            id="filter-to"
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(event) => onChange({ to: event.target.value })}
            className="flex h-10 w-full rounded-md border border-line bg-surface px-2 text-caption text-ink"
          />
        </div>
      </div>

      {active ? (
        <Button type="button" variant="ghost" size="sm" onClick={onClear} className="text-highland">
          Clear filters
        </Button>
      ) : null}
    </section>
  );
}
