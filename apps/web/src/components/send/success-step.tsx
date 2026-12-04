"use client";

import Link from "next/link";
import { useState } from "react";

import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { REVIEW_SENTENCE } from "@/lib/activity/review-copy";

import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";

type SuccessStepProps = {
  reference: string;
  recipient: SendRecipient | null;
  amountMinor: number;
  feeMinor: number | null;
  currency: string;
  review?: boolean;
};

export function SuccessStep({
  reference,
  recipient,
  amountMinor,
  feeMinor,
  currency,
  review = false,
}: SuccessStepProps) {
  const [copied, setCopied] = useState(false);
  const receiptHref = `/activity/${encodeURIComponent(reference)}`;

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="animate-fade-up space-y-6" aria-labelledby="send-title">
      <div className="space-y-3">
        <p
          className={
            review
              ? "inline-flex rounded-md bg-warning/15 px-2 py-1 text-caption font-semibold text-warning"
              : "animate-stamp-in inline-flex origin-left rounded-md bg-success/15 px-2 py-1 text-caption font-semibold uppercase tracking-[0.14em] text-success"
          }
        >
          {review ? "Needs a quick review" : "Recorded"}
        </p>
        <h1 id="send-title" tabIndex={-1} className="font-display text-display text-ink outline-none">
          {review ? "Held" : "Sent"}
        </h1>
        <p className="max-w-sm text-body text-ink-muted">
          {review
            ? `${REVIEW_SENTENCE} The amount stays reserved until we finish it or put it back.`
            : "Twofold confirmed this transfer. Both sides are on the ledger."}
        </p>
      </div>

      <MoneyText minor={amountMinor} currency={currency} className="text-amount-lg text-ink" />
      {feeMinor != null ? (
        <p className="text-caption text-ink-muted">
          Fee <MoneyText minor={feeMinor} currency={currency} className="text-caption text-ink" />
        </p>
      ) : null}

      {recipient ? <RecipientSlip recipient={recipient} /> : null}

      <div className="flex items-center justify-between gap-3 border-y border-line py-3">
        <div>
          <p className="text-caption text-ink-muted">Receipt</p>
          <p className="font-mono text-body text-ink">{reference}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void copyReference()}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>

      <div className="space-y-3">
        <Link
          href={receiptHref}
          className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          View receipt
        </Link>
        <Link
          href="/"
          className="inline-flex h-11 w-full items-center justify-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink"
        >
          Home
        </Link>
        <Link href="/send" className="block text-center text-caption font-semibold text-highland">
          Send again
        </Link>
      </div>
    </section>
  );
}
