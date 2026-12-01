"use client";

import { MoneyText } from "@/components/money/money-text";
import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";
import { Button } from "@/components/ui/button";

type ConfirmStepProps = {
  recipient: SendRecipient;
  amountMinor: number;
  currency: string;
  note: string;
  sending: boolean;
  onSubmit: () => void;
};

export function ConfirmStep({ recipient, amountMinor, currency, note, sending, onSubmit }: ConfirmStepProps) {
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="request-title">
      <div className="space-y-3">
        <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Send this request?
        </h1>
        <RecipientSlip recipient={recipient} />
      </div>

      <dl className="space-y-2 rounded-xl border border-line bg-surface px-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-body text-ink-muted">You are asking for</dt>
          <dd>
            <MoneyText minor={amountMinor} currency={currency} className="text-amount text-highland" />
          </dd>
        </div>
        {note ? (
          <div className="border-t border-line pt-2">
            <dt className="text-caption text-ink-muted">Note</dt>
            <dd className="mt-1 text-body text-ink">{note}</dd>
          </div>
        ) : (
          <p className="border-t border-line pt-2 text-caption text-ink-muted">No note.</p>
        )}
      </dl>

      <p className="text-body text-ink-muted">Nothing moves until they pay. You can cancel it while it is waiting.</p>

      <Button type="button" className="w-full" size="lg" disabled={sending} onClick={onSubmit}>
        {sending ? "Sending the request…" : "Send request"}
      </Button>
      {sending ? (
        <p className="text-center text-caption text-ink" role="status">
          Waiting for Twofold to record the request.
        </p>
      ) : null}
    </section>
  );
}
