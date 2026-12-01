"use client";

import Link from "next/link";

import { MoneyText } from "@/components/money/money-text";
import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";
import { buildPayHref, buildRequestsHref } from "@/lib/request/query";

type DoneStepProps = {
  requestId: string;
  recipient: SendRecipient | null;
  payerLabel: string;
  amountMinor: number;
  currency: string;
  note: string;
};

export function RequestDoneStep({
  requestId,
  recipient,
  payerLabel,
  amountMinor,
  currency,
  note,
}: DoneStepProps) {
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="request-title">
      <div className="space-y-2">
        <p className="text-caption font-semibold uppercase tracking-[0.14em] text-highland">Pending</p>
        <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Request sent
        </h1>
        <p className="text-body text-ink-muted">
          Waiting on {payerLabel}. Nothing has moved.
        </p>
      </div>

      {recipient ? <RecipientSlip recipient={recipient} /> : null}

      <div className="space-y-2 rounded-xl border border-line bg-surface px-4 py-4">
        <MoneyText minor={amountMinor} currency={currency} className="text-amount-lg text-highland" />
        {note ? <p className="text-body text-ink">{note}</p> : null}
      </div>

      <Link
        href={buildPayHref(requestId, { box: "outgoing", step: "view" })}
        className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground"
      >
        View request
      </Link>
      <Link
        href={buildRequestsHref("outgoing")}
        className="inline-flex h-11 w-full items-center justify-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink"
      >
        See requests you sent
      </Link>
      <Link href="/request" className="block text-center text-caption font-semibold text-highland">
        Ask someone else
      </Link>
    </section>
  );
}
