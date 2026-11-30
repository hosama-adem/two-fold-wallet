"use client";

import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { providerLabel } from "@/lib/topup/query";

type ConfirmStepProps = {
  provider: string;
  amountMinor: number;
  currency: string;
  submitting: boolean;
  error: string | null;
  onConfirm: () => void;
};

export function ConfirmStep({
  provider,
  amountMinor,
  currency,
  submitting,
  error,
  onConfirm,
}: ConfirmStepProps) {
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="topup-title">
      <div className="space-y-1">
        <h1 id="topup-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Confirm top-up
        </h1>
        <p className="text-body text-ink-muted">
          We open a {providerLabel(provider)} checkout next. Your wallet stays unchanged until they confirm.
        </p>
      </div>

      <dl className="space-y-3 border-y border-line py-4">
        <div className="flex justify-between gap-3">
          <dt className="text-body text-ink-muted">Provider</dt>
          <dd className="text-body font-semibold text-ink">{providerLabel(provider)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-body text-ink-muted">Amount</dt>
          <dd>
            <MoneyText minor={amountMinor} currency={currency} className="text-amount text-ink" />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-body text-ink-muted">Fee</dt>
          <dd>
            <MoneyText minor={0} currency={currency} className="text-amount text-ink" />
          </dd>
        </div>
      </dl>

      {error ? (
        <p className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-body text-danger" role="alert">
          {error}
        </p>
      ) : null}

      <Button type="button" className="w-full" size="lg" disabled={submitting} onClick={onConfirm}>
        {submitting ? "Starting checkout…" : "Continue to checkout"}
      </Button>
    </section>
  );
}
