"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ActivityFiltersBar } from "@/components/activity/activity-filters";
import { ActivityRowLink } from "@/components/activity/activity-row-link";
import { FlowSkeleton, SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { ActivityRowSkeleton } from "@/components/home/activity-row";
import { Button } from "@/components/ui/button";
import { useActivity } from "@/hooks/use-activity";
import { useOnScreen } from "@/hooks/use-on-screen";
import { downloadStatementCsv } from "@/lib/activity/api";
import {
  buildActivityHref,
  hasActiveFilters,
  parseActivityFilters,
  type ActivityFilters,
} from "@/lib/activity/filters";
import { flattenPages, groupByAddisDay } from "@/lib/activity/group";
import { ApiError } from "@/lib/api/problem";

export function ActivityScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { ready, isAuthenticated } = useSessionGate();

  const filters = useMemo<ActivityFilters>(
    () => parseActivityFilters(searchParams.toString()),
    [searchParams],
  );

  const query = useActivity(filters, ready && isAuthenticated);
  const {
    data,
    isLoading,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    refetch,
  } = query;

  const sentinel = useOnScreen<HTMLDivElement>();
  useEffect(() => {
    if (sentinel.onScreen && hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [sentinel.onScreen, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = useMemo(() => flattenPages(data?.pages ?? []), [data]);
  const groups = useMemo(() => groupByAddisDay(items), [items]);

  const updateFilters = useCallback(
    (patch: Partial<ActivityFilters>) => {
      router.replace(buildActivityHref(patch, filters), { scroll: false });
    },
    [router, filters],
  );

  const clearFilters = useCallback(() => {
    router.replace("/activity", { scroll: false });
  }, [router]);

  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const onDownload = useCallback(async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadStatementCsv(filters);
    } catch (err) {
      setDownloadError(
        err instanceof ApiError
          ? err.problem.detail || "Could not build the statement."
          : "Could not build the statement.",
      );
    } finally {
      setDownloading(false);
    }
  }, [filters]);

  if (!ready) {
    return <FlowSkeleton label="Loading activity" />;
  }

  if (!isAuthenticated) {
    return <SignInGate title="Activity" next="/activity" />;
  }

  return (
    <section className="space-y-4" aria-labelledby="activity-title">
      <header className="flex items-center justify-between gap-3">
        <h1 id="activity-title" className="font-display text-title text-ink">
          Activity
        </h1>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void onDownload()}
          disabled={downloading}
        >
          {downloading ? "Preparing…" : "Export CSV"}
        </Button>
      </header>

      <ActivityFiltersBar filters={filters} onChange={updateFilters} onClear={clearFilters} />

      {downloadError ? (
        <p className="text-caption text-danger" role="alert">
          {downloadError}
        </p>
      ) : null}

      {isLoading ? (
        <ul className="rounded-xl border border-line bg-surface px-4" aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => (
            <ActivityRowSkeleton key={i} />
          ))}
        </ul>
      ) : isError ? (
        <div className="space-y-3 rounded-xl border border-line bg-surface px-4 py-8 text-center" role="alert">
          <p className="font-display text-headline text-ink">Could not load activity</p>
          <p className="text-body text-ink-muted">
            {error instanceof ApiError ? error.problem.detail || "Try again." : "Try again."}
          </p>
          <Button type="button" variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface/60 px-4 py-10 text-center">
          <p className="font-display text-headline text-ink">
            {hasActiveFilters(filters) ? "Nothing matches" : "No moves yet"}
          </p>
          <p className="mt-1 text-body text-ink-muted">
            {hasActiveFilters(filters)
              ? "Try widening the date range or clearing filters."
              : "Send or top up and your history will land here."}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label} className="space-y-1">
              <h2 className="sticky top-0 z-10 bg-background/90 py-1 text-caption font-semibold uppercase tracking-[0.12em] text-ink-muted backdrop-blur">
                {group.label}
              </h2>
              <ul className="rounded-xl border border-line bg-surface px-4">
                {group.items.map((item) => (
                  <ActivityRowLink key={item.id} item={item} />
                ))}
              </ul>
            </section>
          ))}

          <div ref={sentinel.ref} data-e2e="activity-more" aria-hidden className="h-px" />

          {isFetchingNextPage ? (
            <ul className="rounded-xl border border-line bg-surface px-4" aria-busy="true">
              {Array.from({ length: 3 }).map((_, i) => (
                <ActivityRowSkeleton key={i} />
              ))}
            </ul>
          ) : hasNextPage ? (
            <Button type="button" variant="ghost" onClick={() => void fetchNextPage()} className="w-full">
              Load more
            </Button>
          ) : (
            <p className="py-2 text-center text-caption text-ink-muted">That&rsquo;s everything.</p>
          )}
        </div>
      )}
    </section>
  );
}
