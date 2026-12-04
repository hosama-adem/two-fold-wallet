"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import type { components } from "@/api/schema";
import { useAuth } from "@/components/auth/auth-provider";
import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, assertOk } from "@/lib/api/client";
import { ApiError } from "@/lib/api/problem";
import { receiptShareText, receiptTimeline } from "@/lib/activity/receipt";
import { customerStatusWords } from "@/lib/activity/review-copy";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

type ReceiptScreenProps = {
  reference: string;
};

export function ReceiptScreen({ reference }: ReceiptScreenProps) {
  const { isAuthenticated, refresh } = useAuth();
  const [ready, setReady] = useState(isAuthenticated);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    if (isAuthenticated) {
      setReady(true);
      return;
    }
    let cancel = false;
    void refresh().finally(() => {
      if (!cancel) setReady(true);
    });
    return () => {
      cancel = true;
    };
  }, [isAuthenticated, refresh]);

  const receipt = useQuery({
    queryKey: ["receipt", reference],
    enabled: ready && isAuthenticated && reference.length > 0,
    retry: false,
    queryFn: async () =>
      assertOk(
        await api.GET("/v1/transactions/{reference}", {
          params: { path: { reference } },
        }),
      ),
  });

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function shareReceipt(text: string) {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Twofold receipt", text });
        return;
      } catch {
        // User dismissed the sheet, or it is unavailable — fall back to copy.
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setShared(true);
      window.setTimeout(() => setShared(false), 2000);
    } catch {
      setShared(false);
    }
  }

  if (!ready || (isAuthenticated && receipt.isLoading)) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading receipt">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <section className="space-y-3" aria-labelledby="receipt-title">
        <h1 id="receipt-title" className="font-display text-title text-ink">
          Receipt
        </h1>
        <p className="text-body text-ink-muted">Sign in to open this receipt.</p>
        <Link
          href={`/login?next=${encodeURIComponent(`/activity/${reference}`)}`}
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Log in
        </Link>
      </section>
    );
  }

  if (receipt.isError || !receipt.data) {
    const missing = receipt.error instanceof ApiError && receipt.error.status === 404;
    return (
      <section className="space-y-3" role="alert" aria-labelledby="receipt-title">
        <p className="text-caption font-semibold uppercase tracking-[0.14em] text-danger">Receipt</p>
        <h1 id="receipt-title" className="font-display text-title text-ink">
          {missing ? "No receipt here" : "Could not open the receipt"}
        </h1>
        <p className="text-body text-ink-muted">
          {missing
            ? "That reference is not on your account."
            : receipt.error instanceof ApiError
              ? receipt.error.problem.detail || "Try again in a moment."
              : "Try again in a moment."}
        </p>
        <Button type="button" variant="outline" onClick={() => void receipt.refetch()}>
          Try again
        </Button>
      </section>
    );
  }

  const data = receipt.data;
  const party = data.counterparty?.display_name || data.counterparty?.handle || data.counterparty?.phone_masked;
  const verb = data.direction === "in" ? "From" : data.direction === "out" ? "To" : "With";
  const recorded = data.status === "completed";
  const failed = data.status === "failed" || data.status === "reversed" || data.status === "cancelled";
  const stampClass = recorded
    ? "animate-stamp-in origin-left bg-success/15 text-success"
    : failed
      ? "bg-danger/15 text-danger"
      : "bg-warning/15 text-warning";

  return (
    <article className="animate-fade-up space-y-6" aria-labelledby="receipt-title">
      <div className="space-y-3">
        <p
          className={`inline-flex rounded-md px-2 py-1 text-caption font-semibold ${data.status === "needs_review" ? "" : "uppercase tracking-[0.14em]"} ${stampClass}`}
        >
          {data.status === "needs_review" ? "Needs a quick review" : recorded ? "Recorded" : customerStatusWords(data.status)}
        </p>
        <h1 id="receipt-title" className="font-display text-display text-ink">
          Receipt
        </h1>
        <p className="text-caption text-ink-muted">
          {data.created_at_addis}
          {data.created_at ? ` · ${formatRelativeTime(data.created_at)}` : ""}
        </p>
      </div>

      <MoneyText minor={data.amount_minor} currency={data.currency} className="text-amount-lg text-ink" />

      <dl className="space-y-3 border-y border-line py-4">
        {party ? (
          <Line label={verb}>
            <span className="text-body text-ink">{party}</span>
            {data.counterparty?.phone_masked ? (
              <span className="mt-0.5 block font-mono text-caption text-ink-muted">
                {data.counterparty.phone_masked}
              </span>
            ) : null}
          </Line>
        ) : null}
        <Line label="Fee">
          <MoneyText minor={data.fee_minor} currency={data.currency} className="text-amount text-ink" />
        </Line>
        {data.balance_after_minor != null ? (
          <Line label="Balance after">
            <MoneyText
              minor={data.balance_after_minor}
              currency={data.currency}
              className="text-amount text-ink"
            />
          </Line>
        ) : null}
        {data.note ? (
          <Line label="Note">
            <span className="text-body text-ink">{data.note}</span>
          </Line>
        ) : null}
        <Line label="Reference">
          <button
            type="button"
            onClick={() => void copyReference()}
            className="font-mono text-body text-ink underline decoration-dotted underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {copied ? "Copied" : data.reference}
          </button>
        </Line>
      </dl>

      <ReceiptTimeline receipt={data} />

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void shareReceipt(receiptShareText(data))}>
          {shared ? "Copied" : "Share"}
        </Button>
        <Button type="button" variant="outline" onClick={() => void copyReference()}>
          {copied ? "Copied" : "Copy reference"}
        </Button>
        <Link
          href="/send"
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Send again
        </Link>
      </div>
    </article>
  );
}

function ReceiptTimeline({
  receipt,
}: {
  receipt: components["schemas"]["Receipt"];
}) {
  const steps = receiptTimeline(receipt);
  return (
    <ol className="space-y-0" aria-label="Receipt timeline">
      {steps.map((step, index) => (
        <li key={step.id} className="flex gap-3">
          <div className="flex w-5 flex-col items-center">
            <span
              className={cn(
                "mt-1 h-2.5 w-2.5 rounded-full",
                step.state === "done" && "bg-highland",
                step.state === "current" && "bg-copper",
                step.state === "failed" && "bg-danger",
              )}
              aria-hidden
            />
            {index < steps.length - 1 ? (
              <span className="mt-1 w-px flex-1 bg-line" aria-hidden />
            ) : null}
          </div>
          <div className={cn("pb-5", index === steps.length - 1 && "pb-0")}>
            <p
              className={cn(
                "text-body font-semibold",
                step.state === "failed" ? "text-danger" : "text-ink",
              )}
            >
              {step.label}
            </p>
            <p className="text-caption text-ink-muted">{step.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
