"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, assertOk } from "@/lib/api/client";
import { ApiError } from "@/lib/api/problem";
import { formatRelativeTime } from "@/lib/relative-time";

type ReceiptScreenProps = {
  reference: string;
};

export function ReceiptScreen({ reference }: ReceiptScreenProps) {
  const { isAuthenticated, refresh } = useAuth();
  const [ready, setReady] = useState(isAuthenticated);
  const [copied, setCopied] = useState(false);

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
          className={`inline-flex rounded-md px-2 py-1 text-caption font-semibold uppercase tracking-[0.14em] ${stampClass}`}
        >
          {recorded ? "Recorded" : data.status}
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
          <span className="font-mono text-body text-ink">{data.reference}</span>
        </Line>
      </dl>

      <div className="flex flex-wrap gap-2">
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

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
