"use client";

import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { MoneyText } from "@/components/money/money-text";

type NoteStepProps = {
  recipient: SendRecipient;
  amountMinor: number;
  currency: string;
  note: string;
  onNote: (note: string) => void;
  onContinue: () => void;
};

export function NoteStep({ recipient, amountMinor, currency, note, onNote, onContinue }: NoteStepProps) {
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="request-title">
      <div className="space-y-3">
        <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Add a note
        </h1>
        <RecipientSlip recipient={recipient} />
        <MoneyText minor={amountMinor} currency={currency} className="text-amount text-ink" />
      </div>

      <div className="space-y-2">
        <Label htmlFor="request-note">Note</Label>
        <textarea
          id="request-note"
          value={note}
          onChange={(event) => onNote(event.target.value)}
          maxLength={140}
          rows={2}
          placeholder="Lunch, rent, the ride home"
          aria-describedby="request-note-help"
          className="flex w-full resize-none rounded-md border border-line bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p id="request-note-help" className="text-caption text-ink-muted">
          Optional. {note.length} of 140 characters. They see this with the request.
        </p>
      </div>

      <Button type="button" className="w-full" size="lg" onClick={onContinue}>
        Review
      </Button>
    </section>
  );
}
