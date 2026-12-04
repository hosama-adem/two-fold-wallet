"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { useStaff } from "@/components/shell/use-staff";
import { PageHeader } from "@/components/ui";
import { listRiskFlags } from "@/lib/api";
import { formatAgo, formatETB } from "@/lib/format";
import { describeProblem } from "@/lib/problem";
import { OUTCOME_FILTER, STATUS_FILTER, leadRule, parseOutcome, parseStatus } from "@/lib/risk";
import { cn } from "@/lib/utils";

export default function RiskQueuePage() {
  return (
    <Suspense fallback={null}>
      <Queue />
    </Suspense>
  );
}

function Queue() {
  const { data: me } = useStaff();
  const allowed = me?.permissions.includes("risk.review") ?? false;
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const status = parseStatus(params.get("status"));
  const outcome = parseOutcome(params.get("outcome"));
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);

  function replace(next: { status?: string; outcome?: string; q?: string }) {
    const search = new URLSearchParams(params.toString());
    const statusValue = next.status ?? status;
    const outcomeValue = next.outcome ?? outcome;
    const query = next.q ?? q;
    if (statusValue === "open") search.delete("status");
    else search.set("status", statusValue);
    if (!outcomeValue) search.delete("outcome");
    else search.set("outcome", outcomeValue);
    if (!query.trim()) search.delete("q");
    else search.set("q", query.trim());
    const qs = search.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  }

  const flags = useQuery({
    queryKey: ["risk", status, outcome, q],
    queryFn: () =>
      listRiskFlags({
        status,
        ...(outcome ? { outcome } : {}),
        ...(q.trim() ? { q } : {}),
      }),
    enabled: allowed,
  });

  if (!me) return null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Risk queue" title="Payments waiting on a person">
        A held payment is money already set aside. Release finishes it. Return puts the amount back. The customer is
        told it needs a quick review.
      </PageHeader>

      {!allowed ? (
        <p role="alert" className="border border-line bg-surface px-6 py-6 text-body text-ink">
          Your role cannot review held payments.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-3">
              <div role="tablist" aria-label="Decision" className="flex gap-4 border-b border-line">
                {STATUS_FILTER.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={status === item.id}
                    onClick={() => replace({ status: item.id })}
                    className={cn(
                      "-mb-px border-b-2 pb-2 text-body font-semibold",
                      status === item.id ? "border-highland text-ink" : "border-transparent text-ink-muted",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div role="group" aria-label="What is in the queue" className="flex flex-wrap gap-x-4 gap-y-1">
                {OUTCOME_FILTER.map((item) => (
                  <button
                    key={item.id || "all"}
                    type="button"
                    aria-pressed={outcome === item.id}
                    onClick={() => replace({ outcome: item.id })}
                    className={cn(
                      "text-caption font-semibold",
                      outcome === item.id ? "text-highland" : "text-ink-muted",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <form
              className="w-full sm:w-64"
              onSubmit={(e) => {
                e.preventDefault();
                replace({ q: draft });
              }}
            >
              <label htmlFor="risk-q" className="sr-only">
                Search by name, phone, or reference
              </label>
              <input
                id="risk-q"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Name, phone, reference"
                className="h-11 w-full border-b border-line bg-transparent px-1 text-body text-ink placeholder:text-ink-muted"
              />
            </form>
          </div>

          {flags.error ? (
            <p role="alert" className="border border-danger/30 bg-danger/5 px-6 py-6 text-body text-danger">
              {describeProblem(flags.error).message}
            </p>
          ) : flags.isPending ? (
            <div aria-busy="true" className="space-y-3">
              <span className="sr-only" role="status">
                Loading the queue…
              </span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse bg-ink/[0.05]" />
              ))}
            </div>
          ) : flags.data && flags.data.length > 0 ? (
            <ul className="border-y border-line">
              {flags.data.map((item) => (
                <li key={item.id} className="border-b border-line last:border-b-0">
                  <Link
                    href={`/risk/${item.id}`}
                    className={cn(
                      "grid gap-2 py-4 pl-4 pr-1 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-baseline sm:gap-6",
                      item.held ? "border-l-4 border-copper" : "border-l-4 border-transparent",
                    )}
                  >
                    <p className="font-display text-title text-ink">{formatETB(item.amount_minor)}</p>
                    <div className="min-w-0">
                      <p className="truncate text-body font-semibold text-ink">{item.customer.display_name}</p>
                      <p className="truncate text-caption text-ink-muted">
                        {leadRule(item.rules)}
                        {item.reference ? `  ${item.reference}` : ""}
                      </p>
                    </div>
                    <p className="font-mono text-caption text-ink-muted">{formatAgo(item.created_at)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="max-w-md text-body text-ink-muted">
              {status === "open"
                ? "No one is waiting. When a rule reserves a payment, it shows up here, oldest first."
                : "Nothing in this view."}
            </p>
          )}
        </>
      )}
    </div>
  );
}
