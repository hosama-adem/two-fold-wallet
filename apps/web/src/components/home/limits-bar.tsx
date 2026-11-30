"use client";

import type { components } from "@/api/schema";
import { MoneyText } from "@/components/money/money-text";
import { Skeleton } from "@/components/ui/skeleton";
import { useHideBalances } from "@/hooks/use-hide-balances";
import { cn } from "@/lib/utils";

type LimitUsage = components["schemas"]["LimitUsage"];

function usageRatio(used: number, cap: number): number {
  if (cap <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, used / cap));
}

function UsageTrack({
  label,
  used,
  cap,
  currency,
  hidden,
}: {
  label: string;
  used: number;
  cap: number;
  currency: string;
  hidden: boolean;
}) {
  const ratio = usageRatio(used, cap);
  const pct = Math.round(ratio * 100);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-caption font-semibold text-ink">{label}</p>
        <p className="text-caption text-ink-muted">
          <MoneyText minor={used} currency={currency} hidden={hidden} className="text-caption" />
          <span aria-hidden="true"> / </span>
          <span className="sr-only"> of </span>
          <MoneyText minor={cap} currency={currency} hidden={hidden} className="text-caption" />
        </p>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={`${label} usage ${pct} percent`}
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300 ease-out",
            ratio >= 0.9 ? "bg-danger" : ratio >= 0.7 ? "bg-warning" : "bg-highland",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function LimitsBar({
  limits,
  currency = "ETB",
  className,
}: {
  limits: LimitUsage;
  currency?: string;
  className?: string;
}) {
  const { hidden } = useHideBalances();

  return (
    <section
      className={cn("animate-fade-up space-y-4 rounded-xl border border-line bg-surface p-4", className)}
      aria-labelledby="limits-heading"
      style={{ animationDelay: "120ms" }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="limits-heading" className="font-display text-headline text-ink">
          Limits
        </h2>
        <p className="text-caption text-ink-muted">Tier {limits.tier}</p>
      </div>

      <UsageTrack
        label="Daily"
        used={limits.daily_used_minor}
        cap={limits.caps.daily_minor}
        currency={currency}
        hidden={hidden}
      />
      <UsageTrack
        label="Monthly"
        used={limits.monthly_used_minor}
        cap={limits.caps.monthly_minor}
        currency={currency}
        hidden={hidden}
      />
      <UsageTrack
        label="Balance cap"
        used={limits.balance_minor}
        cap={limits.caps.max_balance_minor}
        currency={currency}
        hidden={hidden}
      />
    </section>
  );
}

export function LimitsBarSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("space-y-4 rounded-xl border border-line bg-surface p-4", className)}
      aria-busy="true"
      aria-label="Loading limits"
    >
      <Skeleton className="h-5 w-20" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
    </div>
  );
}
