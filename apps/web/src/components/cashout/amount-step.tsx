"use client";

import { MoneyText } from "@/components/money/money-text";
import { Keypad } from "@/components/send/keypad";
import { Button } from "@/components/ui/button";
import type { PayoutDestination } from "@/lib/cashout/api";
import { appendAmountDigit, backspaceAmount, digitsFromWholeBirr, minorFromDigits } from "@/lib/send/amount";
import { providerLabel } from "@/lib/topup/query";

const PRESETS = [50, 100, 200, 500] as const;

type AmountStepProps = {
  destination: PayoutDestination;
  digits: string;
  onDigits: (digits: string) => void;
  currency: string;
  feeMinor: number;
  availableMinor: number | null;
  canWithdraw: boolean;
  onContinue: () => void;
};

export function CashOutAmountStep({
  destination,
  digits,
  onDigits,
  currency,
  feeMinor,
  availableMinor,
  canWithdraw,
  onContinue,
}: AmountStepProps) {
  const minor = minorFromDigits(digits);
  const total = minor + feeMinor;
  const over = availableMinor != null && total > availableMinor;

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="cashout-title">
      <div className="space-y-1">
        <h1 id="cashout-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          How much to cash out?
        </h1>
        <p className="text-body text-ink-muted">
          To {destination.label} · {providerLabel(destination.provider)} · {destination.identifier_masked}
        </p>
      </div>

      {!canWithdraw ? (
        <div className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3" role="status">
          <p className="font-display text-headline text-warning">Cash-out locked</p>
          <p className="mt-1 text-body text-ink-muted">
            Your KYC tier does not allow withdrawals yet. You can still review an amount — the server will refuse the send.
          </p>
        </div>
      ) : null}

      <div className="space-y-1 text-center">
        <MoneyText minor={minor} currency={currency} live className="text-[2.5rem] leading-none text-ink" />
        {availableMinor != null ? (
          <p className="text-caption text-ink-muted">
            Available{" "}
            <MoneyText minor={availableMinor} currency={currency} className="text-caption text-ink" />
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-4 gap-2">
        {PRESETS.map((whole) => {
          const preset = digitsFromWholeBirr(whole);
          const selected = digits === preset;
          return (
            <button
              key={whole}
              type="button"
              aria-pressed={selected}
              aria-label={`${whole} birr`}
              onClick={() => onDigits(preset)}
              className={`h-10 rounded-md border text-caption font-semibold ${
                selected
                  ? "border-highland bg-highland text-primary-foreground"
                  : "border-line bg-surface text-ink"
              }`}
            >
              {whole}
            </button>
          );
        })}
      </div>

      <Keypad
        label="Cash-out amount keypad"
        onDigit={(digit) => onDigits(appendAmountDigit(digits, digit))}
        onBackspace={() => onDigits(backspaceAmount(digits))}
      />

      <dl className="space-y-2">
        <div className="flex justify-between gap-3">
          <dt className="text-body text-ink-muted">Fee</dt>
          <dd>
            <MoneyText minor={feeMinor} currency={currency} className="text-amount text-ink" />
          </dd>
        </div>
        <div className="flex justify-between gap-3 border-t border-line pt-2">
          <dt className="text-body font-semibold text-ink">You pay</dt>
          <dd>
            <MoneyText minor={total} currency={currency} className="text-amount text-highland" />
          </dd>
        </div>
      </dl>

      {over ? (
        <p className="text-caption text-warning" role="status">
          That total is above your available balance. The server will refuse the cash-out.
        </p>
      ) : null}

      <p className="text-caption text-ink-muted">
        Demo tip: amounts ending in .13 make the simulator decline and refund the hold.
      </p>

      <Button type="button" className="w-full" size="lg" disabled={minor <= 0} onClick={onContinue}>
        Review
      </Button>
    </section>
  );
}
