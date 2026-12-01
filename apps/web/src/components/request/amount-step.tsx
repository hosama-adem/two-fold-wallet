"use client";

import { MoneyText } from "@/components/money/money-text";
import { Keypad } from "@/components/send/keypad";
import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";
import { Button } from "@/components/ui/button";
import { appendAmountDigit, backspaceAmount, digitsFromWholeBirr, minorFromDigits } from "@/lib/send/amount";

const PRESETS = [50, 100, 200, 500] as const;

type AmountStepProps = {
  recipient: SendRecipient;
  digits: string;
  onDigits: (digits: string) => void;
  currency: string;
  onContinue: () => void;
};

export function RequestAmountStep({ recipient, digits, onDigits, currency, onContinue }: AmountStepProps) {
  const minor = minorFromDigits(digits);

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="request-title">
      <div className="space-y-3">
        <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          How much?
        </h1>
        <RecipientSlip recipient={recipient} />
      </div>

      <div className="space-y-2 text-center">
        <MoneyText minor={minor} currency={currency} live className="text-[2.5rem] leading-none text-ink" />
        <p className="text-caption text-ink-muted">They pay this. The fee is quoted when they accept.</p>
      </div>

      <p className="text-caption text-ink-muted">Quick amounts, in birr</p>
      <div className="grid grid-cols-4 gap-2">
        {PRESETS.map((whole) => {
          const preset = digitsFromWholeBirr(whole);
          const selected = digits === preset;
          return (
            <button
              key={whole}
              type="button"
              className={`h-10 rounded-md border text-caption font-semibold ${
                selected
                  ? "border-highland bg-highland text-primary-foreground"
                  : "border-line bg-surface text-ink"
              }`}
              aria-pressed={selected}
              aria-label={`${whole} birr`}
              onClick={() => onDigits(preset)}
            >
              {whole}
            </button>
          );
        })}
      </div>

      <Keypad
        label="Amount keypad"
        onDigit={(digit) => onDigits(appendAmountDigit(digits, digit))}
        onBackspace={() => onDigits(backspaceAmount(digits))}
      />

      <Button type="button" className="w-full" size="lg" disabled={minor <= 0} onClick={onContinue}>
        Add a note
      </Button>
    </section>
  );
}
