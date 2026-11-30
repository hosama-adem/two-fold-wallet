import type { ReactNode } from "react";

import { MoneyText } from "@/components/money/money-text";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type FeePreviewProps = {
  currency: string;
  amountMinor: number;
  feeMinor: number | null;
  totalMinor: number | null;
  pending: boolean;
  /** Pulse once when a fresh server quote locks in. */
  locked?: boolean;
};

export function FeePreview({
  currency,
  amountMinor,
  feeMinor,
  totalMinor,
  pending,
  locked = false,
}: FeePreviewProps) {
  if (pending) {
    return (
      <div className="space-y-3" aria-busy="true" aria-live="polite" aria-label="Calculating the fee">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-48" />
      </div>
    );
  }

  if (feeMinor == null || totalMinor == null) {
    return (
      <p className="text-caption text-ink-muted">The fee appears here once Twofold prices this amount.</p>
    );
  }

  return (
    <div
      key={`${amountMinor}:${feeMinor}`}
      className={cn("space-y-3", locked && "animate-lock-pulse")}
      aria-live="polite"
    >
      <dl className="space-y-2">
        <Row label="They receive">
          <MoneyText minor={amountMinor} currency={currency} className="text-amount text-ink" />
        </Row>
        <Row label="Fee">
          <span className="inline-flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-copper" aria-hidden />
            <MoneyText minor={feeMinor} currency={currency} className="text-amount text-ink" />
          </span>
        </Row>
        <div className="flex items-end justify-between gap-3 border-t border-line pt-3">
          <dt className="text-body font-semibold text-ink">You pay</dt>
          <dd>
            <MoneyText minor={totalMinor} currency={currency} className="text-amount-lg text-highland" />
          </dd>
        </div>
      </dl>
      {locked ? (
        <p className="text-caption text-ink-muted">
          Fee locked at this quote. If it changes before we record the transfer, nothing moves.
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-body text-ink-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
