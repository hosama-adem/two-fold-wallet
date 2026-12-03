"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronRight, Search, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";

import { useStaff } from "@/components/shell/use-staff";
import { Badge, Button, PageHeader } from "@/components/ui";
import { searchTransactions, type TransactionQuery, type TransactionSummary } from "@/lib/api";
import { formatDateTime, formatETB, shortId } from "@/lib/format";
import {
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  KIND_LABEL,
  STATUS_LABEL,
  statusTone,
  type ExplorerFilters,
  type TransactionKind,
  type TransactionStatus,
} from "@/lib/ledger";
import { describeProblem } from "@/lib/problem";
import { cn } from "@/lib/utils";

export default function TransactionsPage() {
  return (
    <Suspense fallback={null}>
      <Explorer />
    </Suspense>
  );
}

function Explorer() {
  const { data: me } = useStaff();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlFilters = useMemo(() => filtersFromParams(new URLSearchParams(params.toString())), [params]);
  const [text, setText] = useState(urlFilters.q);
  const allowed = me?.permissions.includes("ledger.read") ?? false;

  function apply(next: ExplorerFilters) {
    const qs = filtersToParams(next).toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  useEffect(() => {
    const t = setTimeout(() => {
      const q = text.trim();
      if (q.length === 1 || q === urlFilters.q) return;
      apply({ ...urlFilters, q });
    }, 300);
    return () => clearTimeout(t);
    // apply reads the latest filters; re-running on them would undo typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const query: TransactionQuery = useMemo(() => {
    const out: TransactionQuery = {};
    if (urlFilters.q) out.q = urlFilters.q;
    if (urlFilters.status) out.status = urlFilters.status;
    if (urlFilters.kind) out.kind = urlFilters.kind;
    if (urlFilters.from) out.from = urlFilters.from;
    if (urlFilters.to) out.to = urlFilters.to;
    if (urlFilters.user_id) out.user_id = urlFilters.user_id;
    return out;
  }, [urlFilters]);

  const results = useInfiniteQuery({
    queryKey: ["transactions", query],
    queryFn: ({ pageParam }) => searchTransactions(pageParam ? { ...query, cursor: pageParam } : query),
    initialPageParam: "",
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: allowed,
    placeholderData: keepPreviousData,
  });

  if (!me) return null;
  const items = results.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = Object.entries(urlFilters).some(([k, v]) => k !== "q" && v);
  const person = urlFilters.user_id ? partyName(items, urlFilters.user_id) : null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Ledger" title="Every payment, both sides">
        Find a payment by its reference, by who sent or received it, by status, or by day. Open one to see its
        journal: debits on the left, credits on the right, and the difference, which is always zero.
      </PageHeader>

      {!allowed ? (
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot read the ledger.
        </p>
      ) : (
        <>
          <section aria-label="Filters" className="space-y-3">
            <form role="search" onSubmit={(e) => e.preventDefault()} className="relative">
              <label htmlFor="txn-search" className="sr-only">
                Search transactions
              </label>
              <Search
                aria-hidden
                className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-muted"
              />
              <input
                id="txn-search"
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="TF-7K2M9QXA, Almaz, 0911 22 33 44, or a transaction ID"
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                className="h-14 w-full rounded-lg border border-line bg-surface pl-12 pr-32 font-mono text-body text-ink shadow-sm placeholder:font-sans placeholder:text-ink-muted"
              />
              <span
                aria-live="polite"
                className="absolute right-4 top-1/2 -translate-y-1/2 font-mono text-[0.75rem] uppercase tracking-wider text-ink-muted"
              >
                {results.isFetching ? "Searching…" : results.data ? `${items.length}${results.hasNextPage ? "+" : ""} found` : ""}
              </span>
            </form>

            <div className="flex flex-wrap items-end gap-3">
              <FilterSelect
                id="status"
                label="Status"
                value={urlFilters.status}
                options={STATUS_LABEL}
                onChange={(v) => apply({ ...urlFilters, status: v as TransactionStatus | "" })}
              />
              <FilterSelect
                id="kind"
                label="Kind"
                value={urlFilters.kind}
                options={KIND_LABEL}
                onChange={(v) => apply({ ...urlFilters, kind: v as TransactionKind | "" })}
              />
              <DateField id="from" label="From" value={urlFilters.from} onChange={(v) => apply({ ...urlFilters, from: v })} />
              <DateField id="to" label="To" value={urlFilters.to} onChange={(v) => apply({ ...urlFilters, to: v })} />
              {urlFilters.user_id ? (
                <span className="inline-flex h-11 items-center gap-2 rounded-md border border-highland/40 bg-highland/[0.06] pl-3 pr-1.5 text-caption font-semibold text-ink">
                  <UserRound aria-hidden className="h-4 w-4 text-highland" />
                  {person ?? `Customer ••${shortId(urlFilters.user_id)}`}
                  <button
                    type="button"
                    onClick={() => apply({ ...urlFilters, user_id: "" })}
                    className="rounded p-1 text-ink-muted hover:bg-ink/5 hover:text-ink"
                    aria-label="Show everyone"
                  >
                    <X aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : null}
              {filtered || urlFilters.q ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setText("");
                    apply(EMPTY_FILTERS);
                  }}
                >
                  Clear all
                </Button>
              ) : null}
            </div>
          </section>

          {results.error ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-6 text-body text-danger">
              {describeProblem(results.error).message}
            </p>
          ) : results.isPending ? (
            <ResultSkeleton />
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
              <p className="text-body font-semibold text-ink">No payment matches these filters.</p>
              <p className="mt-1 text-caption text-ink-muted">
                References look like TF-7K2M9QXA. Try part of one, a wider date range, or clear a filter.
              </p>
            </div>
          ) : (
            <section aria-label="Transactions" className="space-y-4">
              <div className="overflow-hidden rounded-lg border border-line bg-surface">
                <div
                  aria-hidden
                  className="hidden grid-cols-[10rem_minmax(0,1fr)_8rem_9rem_7.5rem_1rem] gap-4 border-b border-line bg-ink/[0.02] px-5 py-2.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-ink-muted lg:grid"
                >
                  <span>Reference</span>
                  <span>Who</span>
                  <span>Status</span>
                  <span className="text-right">Amount</span>
                  <span className="text-right">When</span>
                  <span />
                </div>
                <ul className="divide-y divide-line">
                  {items.map((t) => (
                    <Row key={t.id} txn={t} />
                  ))}
                </ul>
              </div>
              {results.hasNextPage ? (
                <div className="flex justify-center">
                  <Button variant="outline" busy={results.isFetchingNextPage} onClick={() => void results.fetchNextPage()}>
                    {results.isFetchingNextPage ? "Loading…" : "Show older payments"}
                  </Button>
                </div>
              ) : (
                <p className="text-center text-caption text-ink-muted">That is everything that matches.</p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Row({ txn: t }: { txn: TransactionSummary }) {
  return (
    <li>
      <Link
        href={`/transactions/${t.id}`}
        className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3.5 transition-colors hover:bg-highland/[0.03] lg:grid-cols-[10rem_minmax(0,1fr)_8rem_9rem_7.5rem_1rem]"
      >
        <span className="font-mono text-body font-semibold text-ink group-hover:text-highland">{t.reference}</span>
        <span className="order-3 col-span-2 flex min-w-0 items-center gap-2 text-caption text-ink lg:order-none lg:col-span-1">
          <span className="shrink-0 font-semibold">{KIND_LABEL[t.kind]}</span>
          <span className="truncate text-ink-muted">
            {t.from?.display_name ?? "Provider"}
            <ArrowRight aria-label="to" className="mx-1 inline h-3 w-3" />
            {t.to?.display_name ?? "Provider"}
          </span>
        </span>
        <span className="order-4 lg:order-none">
          <Badge tone={statusTone(t.status)}>{STATUS_LABEL[t.status]}</Badge>
        </span>
        <span className="text-right font-mono text-body font-semibold text-ink">
          {formatETB(t.amount_minor)}
          {t.fee_minor > 0 ? (
            <span className="block text-[0.7rem] font-normal text-ink-muted">+{formatETB(t.fee_minor)} fee</span>
          ) : null}
        </span>
        <span className="order-5 hidden text-right text-caption text-ink-muted lg:order-none lg:block">
          {formatDateTime(t.created_at)}
        </span>
        <ChevronRight
          aria-hidden
          className="hidden h-4 w-4 text-ink-muted transition-transform group-hover:translate-x-0.5 lg:block"
        />
      </Link>
    </li>
  );
}

function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { [key: string]: string };
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={`filter-${id}`} className="block text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-ink-muted">
        {label}
      </label>
      <select
        id={`filter-${id}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "h-11 rounded-md border bg-surface px-3 text-caption font-semibold text-ink",
          value ? "border-highland/50" : "border-line",
        )}
      >
        <option value="">Any</option>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </div>
  );
}

function DateField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={`filter-${id}`} className="block text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-ink-muted">
        {label}
      </label>
      <input
        id={`filter-${id}`}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "h-11 rounded-md border bg-surface px-3 font-mono text-caption text-ink",
          value ? "border-highland/50" : "border-line",
        )}
      />
    </div>
  );
}

function partyName(items: TransactionSummary[], userId: string): string | null {
  for (const t of items) {
    if (t.from?.user_id === userId) return t.from.display_name;
    if (t.to?.user_id === userId) return t.to.display_name;
  }
  return null;
}

function ResultSkeleton() {
  return (
    <ul aria-hidden className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
      {[0, 1, 2, 3, 4].map((i) => (
        <li key={i} className="flex items-center gap-6 px-5 py-4">
          <span className="h-4 w-28 animate-pulse rounded bg-ink/[0.07]" />
          <span className="h-3.5 flex-1 animate-pulse rounded bg-ink/[0.05]" />
          <span className="h-4 w-20 animate-pulse rounded bg-ink/[0.06]" />
        </li>
      ))}
    </ul>
  );
}
