"use client";

import { MoneyText } from "@/components/money/money-text";
import { Keypad } from "@/components/send/keypad";
import { Button } from "@/components/ui/button";
import { appendAmountDigit, backspaceAmount, digitsFromWholeBirr, minorFromDigits } from "@/lib/send/amount";
import { topUpScenarioHint } from "@/lib/money-status/copy";
import { providerLabel } from "@/lib/topup/query";

const PRESETS = [50, 100, 200, 500] as const;

type AmountStepProps = {
  provider: string;
  digits: string;
  onDigits: (digits: string) => void;
  currency: string;
  onContinue: () => void;
};

export function TopUpAmountStep({
  provider,
  digits,
  onDigits,
  currency,
  onContinue,
}: AmountStepProps) {
  const minor = minorFromDigits(digits);
  const hint = topUpScenarioHint(minor);

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="topup-title">
      <div className="space-y-1">
        <h1 id="topup-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          How much to add?
        </h1>
        <p className="text-body text-ink-muted">
          Via {providerLabel(provider)}. Top-ups are free. The fee is zero.
        </p>
      </div>

      <div className="text-center">
        <MoneyText minor={minor} currency={currency} live className="text-[2.5rem] leading-none text-ink" />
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
        label="Top-up amount keypad"
        onDigit={(digit) => onDigits(appendAmountDigit(digits, digit))}
        onBackspace={() => onDigits(backspaceAmount(digits))}
      />

      {hint ? (
        <p className="rounded-xl border border-copper/40 bg-copper/10 px-4 py-3 text-caption text-ink" role="note">
          {hint}
        </p>
      ) : (
        <p className="text-caption text-ink-muted">
          Demo tip: amounts ending in .13 decline, .77 delay, .99 stay pending.
        </p>
      )}

      <Button type="button" className="w-full" size="lg" disabled={minor <= 0} onClick={onContinue}>
        Review
      </Button>
    </section>
  );
}
