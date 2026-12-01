"use client";

import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import type { PayoutDestination } from "@/lib/cashout/api";
import { providerLabel } from "@/lib/topup/query";

type ReviewStepProps = {
  destination: PayoutDestination;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  onContinue: () => void;
};

export function CashOutReviewStep({
  destination,
  amountMinor,
  feeMinor,
  currency,
  onContinue,
}: ReviewStepProps) {
  const total = amountMinor + feeMinor;

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="cashout-title">
      <div className="space-y-1">
        <h1 id="cashout-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Check the cash-out
        </h1>
        <p className="text-body text-ink-muted">
          On PIN, funds move to a hold immediately. They return if the provider fails.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-surface px-4 py-4">
        <p className="font-display text-headline text-ink">{destination.label}</p>
        <p className="text-caption text-ink-muted">
          {providerLabel(destination.provider)} · {destination.identifier_masked}
        </p>
      </div>

      <dl className="space-y-3">
        <div className="flex justify-between gap-3">
          <dt className="text-body text-ink-muted">They receive</dt>
          <dd>
            <MoneyText minor={amountMinor} currency={currency} className="text-amount text-ink" />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-body text-ink-muted">Fee</dt>
          <dd>
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-copper" aria-hidden />
              <MoneyText minor={feeMinor} currency={currency} className="text-amount text-ink" />
            </span>
          </dd>
        </div>
        <div className="flex justify-between gap-3 border-t border-line pt-3">
          <dt className="text-body font-semibold text-ink">You pay</dt>
          <dd>
            <MoneyText minor={total} currency={currency} className="text-amount-lg text-highland" />
          </dd>
        </div>
      </dl>

      <Button type="button" className="w-full" size="lg" onClick={onContinue}>
        Enter PIN
      </Button>
    </section>
  );
}
