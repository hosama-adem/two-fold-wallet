"use client";

import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { appendAmountDigit, backspaceAmount, digitsFromWholeBirr, minorFromDigits } from "@/lib/send/amount";
import type { ProblemView } from "@/lib/send/problems";
import { FeePreview } from "@/components/send/fee-preview";
import { Keypad } from "@/components/send/keypad";
import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";

const PRESETS = [50, 100, 200, 500] as const;

type AmountStepProps = {
  recipient: SendRecipient;
  digits: string;
  onDigits: (digits: string) => void;
  currency: string;
  availableMinor: number | null;
  hiddenBalance: boolean;
  dailyRemainingMinor: number | null;
  feeMinor: number | null;
  totalMinor: number | null;
  feePending: boolean;
  problem: ProblemView | null;
  onContinue: () => void;
};

export function AmountStep({
  recipient,
  digits,
  onDigits,
  currency,
  availableMinor,
  hiddenBalance,
  dailyRemainingMinor,
  feeMinor,
  totalMinor,
  feePending,
  problem,
  onContinue,
}: AmountStepProps) {
  const minor = minorFromDigits(digits);
  const overAvailable =
    availableMinor != null && totalMinor != null && totalMinor > availableMinor;

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="send-title">
      <div className="space-y-3">
        <h1 id="send-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          How much?
        </h1>
        <RecipientSlip recipient={recipient} />
      </div>

      <div className="space-y-1 text-center">
        <MoneyText
          minor={minor}
          currency={currency}
          live
          className="text-[2.5rem] leading-none text-ink"
        />
        {availableMinor != null ? (
          <p className="text-caption text-ink-muted">
            Available{" "}
            <MoneyText
              minor={availableMinor}
              currency={currency}
              hidden={hiddenBalance}
              className="text-caption text-ink"
            />
          </p>
        ) : null}
        {dailyRemainingMinor != null ? (
          <p className="text-caption text-ink-muted">
            Daily room{" "}
            <MoneyText minor={dailyRemainingMinor} currency={currency} className="text-caption text-ink" />
          </p>
        ) : null}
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

      {problem ? (
        <div className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-4" role="alert">
          <p className="font-display text-headline text-danger">{problem.title}</p>
          <p className="mt-1 text-body text-ink-muted">{problem.body}</p>
        </div>
      ) : (
        <FeePreview
          currency={currency}
          amountMinor={minor}
          feeMinor={feeMinor}
          totalMinor={totalMinor}
          pending={feePending}
          locked={false}
        />
      )}

      {overAvailable ? (
        <p className="text-caption text-warning" role="status">
          That total is above your available balance. You can still review it — the server will refuse the send.
        </p>
      ) : null}

      <Button type="button" className="w-full" size="lg" disabled={minor <= 0} onClick={onContinue}>
        Review fee
      </Button>
    </section>
  );
}
