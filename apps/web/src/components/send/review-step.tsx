"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { sanitizeNote } from "@/lib/send/query";

import { FeePreview } from "@/components/send/fee-preview";
import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";

type ReviewStepProps = {
  recipient: SendRecipient;
  currency: string;
  amountMinor: number;
  feeMinor: number | null;
  totalMinor: number | null;
  feePending: boolean;
  note: string;
  onNote: (note: string) => void;
  onContinue: () => void;
};

export function ReviewStep({
  recipient,
  currency,
  amountMinor,
  feeMinor,
  totalMinor,
  feePending,
  note,
  onNote,
  onContinue,
}: ReviewStepProps) {
  const ready = feeMinor != null && totalMinor != null && !feePending;

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="send-title">
      <div className="space-y-1">
        <h1 id="send-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Check the total
        </h1>
        <p className="text-body text-ink-muted">
          This is the debit we will ask you to confirm. Nothing moves on this screen.
        </p>
      </div>

      <RecipientSlip recipient={recipient} />

      <FeePreview
        currency={currency}
        amountMinor={amountMinor}
        feeMinor={feeMinor}
        totalMinor={totalMinor}
        pending={feePending}
        locked={ready}
      />

      <div className="space-y-1.5">
        <Label htmlFor="send-note">Note, optional</Label>
        <textarea
          id="send-note"
          value={note}
          maxLength={140}
          rows={2}
          placeholder="Lunch, rent, thanks"
          onChange={(event) => onNote(sanitizeNote(event.target.value))}
          className="flex w-full resize-none rounded-md border border-line bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="text-caption text-ink-muted">{note.length}/140</p>
      </div>

      <Button type="button" className="w-full" size="lg" disabled={!ready} onClick={onContinue}>
        Enter PIN
      </Button>
    </section>
  );
}
