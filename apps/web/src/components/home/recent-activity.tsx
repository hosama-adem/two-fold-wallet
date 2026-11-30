"use client";

import Link from "next/link";

import type { components } from "@/api/schema";
import { ActivityRow, ActivityRowSkeleton } from "@/components/home/activity-row";
import { cn } from "@/lib/utils";

type HistoryItem = components["schemas"]["HistoryItem"];

export function RecentActivity({
  items,
  className,
}: {
  items: HistoryItem[];
  className?: string;
}) {
  return (
    <section
      className={cn("animate-fade-up space-y-3", className)}
      aria-labelledby="recent-activity-heading"
      style={{ animationDelay: "80ms" }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="recent-activity-heading" className="font-display text-headline text-ink">
          Recent activity
        </h2>
        <Link
          href="/activity"
          className="text-caption font-semibold text-highland hover:underline focus-visible:rounded-sm"
        >
          See all
        </Link>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface/60 px-4 py-8 text-center">
          <p className="font-display text-headline text-ink">No moves yet</p>
          <p className="mt-1 text-body text-ink-muted">
            Send or top up and your last five will land here.
          </p>
          <Link
            href="/send"
            className="mt-4 inline-flex h-11 items-center justify-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink"
          >
            Send money
          </Link>
        </div>
      ) : (
        <ul className="rounded-xl border border-line bg-surface px-4">
          {items.map((item) => (
            <ActivityRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function RecentActivitySkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-3", className)} aria-busy="true" aria-label="Loading recent activity">
      <div className="flex justify-between">
        <div className="h-5 w-36 animate-pulse rounded-md bg-muted" />
        <div className="h-4 w-14 animate-pulse rounded-md bg-muted" />
      </div>
      <ul className="rounded-xl border border-line bg-surface px-4">
        {Array.from({ length: 5 }).map((_, i) => (
          <ActivityRowSkeleton key={i} />
        ))}
      </ul>
    </div>
  );
}
