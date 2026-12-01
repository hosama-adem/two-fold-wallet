"use client";

import { Button } from "@/components/ui/button";
import { providerLabel } from "@/lib/topup/query";

type CheckoutStepProps = {
  provider: string;
  providerRef: string;
  onReturn: () => void;
};

/**
 * Stand-in for the provider-hosted checkout page.
 * The rail already has the collection; returning starts the status timeline.
 */
export function CheckoutStep({ provider, providerRef, onReturn }: CheckoutStepProps) {
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="topup-title">
      <div className="space-y-1">
        <p className="text-caption font-semibold uppercase tracking-[0.14em] text-copper-ink">
          {providerLabel(provider)} checkout
        </p>
        <h1 id="topup-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Finish on the provider
        </h1>
        <p className="text-body text-ink-muted">
          In production this would be their page. Here the simulator already accepted the collection and
          will webhook on its own.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-surface px-4 py-4">
        <p className="text-caption text-ink-muted">Checkout reference</p>
        <p className="mt-1 break-all font-mono text-body text-ink">{providerRef}</p>
      </div>

      <p className="text-caption text-ink-muted">
        Approve if your rail asks. Then return here — we wait for the signed webhook before crediting.
      </p>

      <Button type="button" className="w-full" size="lg" onClick={onReturn}>
        Return to Twofold
      </Button>
    </section>
  );
}
