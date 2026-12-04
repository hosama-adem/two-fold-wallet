"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { ScrollText, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";

import { useStaff } from "@/components/shell/use-staff";
import { Button, PageHeader } from "@/components/ui";
import { listAuditLogs, type AuditQuery } from "@/lib/api";
import {
  ACTOR_LABEL,
  actionLabel,
  auditFiltersFromParams,
  auditFiltersToParams,
  EMPTY_AUDIT,
  summaryReason,
  summaryTransactionId,
  type ActorKind,
  type AuditFilters,
} from "@/lib/audit";
import { formatDateTime, shortId } from "@/lib/format";
import { describeProblem } from "@/lib/problem";
import { cn } from "@/lib/utils";

export default function AuditPage() {
  return (
    <Suspense fallback={null}>
      <Trail />
    </Suspense>
  );
}

function Trail() {
  const { data: me } = useStaff();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => auditFiltersFromParams(new URLSearchParams(params.toString())), [params]);
  const [text, setText] = useState(filters.q);
  const allowed = me?.permissions.includes("audit.read") ?? false;

  function apply(next: AuditFilters) {
    const qs = auditFiltersToParams(next).toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  useEffect(() => {
    const t = setTimeout(() => {
      const q = text.trim();
      if (q.length === 1 || q === filters.q) return;
      apply({ ...filters, q });
    }, 300);
    return () => clearTimeout(t);
    // The latest filters are read when the typed text settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const query: AuditQuery = useMemo(() => {
    const out: AuditQuery = {};
    if (filters.q) out.q = filters.q;
    if (filters.action) out.action = filters.action;
    if (filters.actor_kind) out.actor_kind = filters.actor_kind;
    if (filters.from) out.from = filters.from;
    if (filters.to) out.to = filters.to;
    return out;
  }, [filters]);

  const results = useInfiniteQuery({
    queryKey: ["audit-logs", query],
    queryFn: ({ pageParam }) => listAuditLogs(pageParam ? { ...query, cursor: pageParam } : query),
    initialPageParam: "",
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: allowed,
    placeholderData: keepPreviousData,
  });

  if (!me) return null;
  const items = results.data?.pages.flatMap((p) => p.items) ?? [];
  const actions = results.data?.pages[0]?.actions ?? [];

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Audit trail" title="What happened, and who did it">
        Sign-ins, KYC decisions, freezes, and adjustments. Rows are added, never edited. Filter by the person, the
        action, or the day in Addis Ababa.
      </PageHeader>

      {!allowed ? (
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot read the audit trail.
        </p>
      ) : (
        <>
          <section aria-label="Filters" className="space-y-3">
            <form role="search" onSubmit={(e) => e.preventDefault()} className="relative">
              <label htmlFor="audit-search" className="sr-only">
                Search the trail
              </label>
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                id="audit-search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Name, action, or id"
                className="h-11 w-full rounded-md border border-line bg-surface pl-10 pr-3 text-body text-ink placeholder:text-ink-muted"
              />
            </form>
            <div className="flex flex-wrap gap-2">
              <FilterSelect
                id="action"
                label="Action"
                value={filters.action}
                onChange={(action) => apply({ ...filters, action })}
                options={[["", "All actions"], ...actions.map((a) => [a, actionLabel(a)] as [string, string])]}
              />
              <FilterSelect
                id="who"
                label="Who"
                value={filters.actor_kind}
                onChange={(actor_kind) => apply({ ...filters, actor_kind: actor_kind as AuditFilters["actor_kind"] })}
                options={[
                  ["", "Anyone"],
                  ["staff", ACTOR_LABEL.staff],
                  ["user", ACTOR_LABEL.user],
                  ["system", ACTOR_LABEL.system],
                  ["anonymous", ACTOR_LABEL.anonymous],
                ]}
              />
              <DateField id="from" label="From" value={filters.from} onChange={(from) => apply({ ...filters, from })} />
              <DateField id="to" label="To" value={filters.to} onChange={(to) => apply({ ...filters, to })} />
              {filters.q || filters.action || filters.actor_kind || filters.from || filters.to ? (
                <button
                  type="button"
                  onClick={() => {
                    setText("");
                    apply(EMPTY_AUDIT);
                  }}
                  className="h-11 px-3 text-caption font-semibold text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              ) : null}
            </div>
          </section>

          {results.error ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-6 text-body text-danger">
              {describeProblem(results.error).message}
            </p>
          ) : results.isPending ? (
            <div aria-busy="true" className="space-y-3">
              <span className="sr-only" role="status">
                Loading the trail…
              </span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-ink/[0.05]" />
              ))}
            </div>
          ) : items.length > 0 ? (
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
              {items.map((item) => {
                const reason = summaryReason(item.summary);
                const txn = summaryTransactionId(item.summary);
                const who = item.actor_name ?? ACTOR_LABEL[item.actor_kind as ActorKind] ?? item.actor_kind;
                return (
                  <li key={item.id} className="flex gap-3 px-4 py-3.5">
                    <ScrollText aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                    <div className="min-w-0 flex-1">
                      <p className="text-body text-ink">
                        <span className="font-semibold">{who}</span>
                        {item.actor_role ? <span className="text-ink-muted"> · {item.actor_role}</span> : null}
                        <span className="text-ink-muted"> {actionLabel(item.action).toLowerCase()}</span>
                      </p>
                      {reason ? <p className="text-caption text-ink-muted">{reason}</p> : null}
                      <p className="mt-1 flex flex-wrap gap-x-3 text-[0.75rem] text-ink-muted">
                        <time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time>
                        {item.target_type ? (
                          <span className="font-mono">
                            {item.target_type}
                            {item.target_id ? ` ••${shortId(item.target_id)}` : ""}
                          </span>
                        ) : null}
                        {txn ? (
                          <Link href={`/transactions/${txn}`} className="text-highland underline-offset-4 hover:underline">
                            Journal
                          </Link>
                        ) : null}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-line bg-surface px-6 py-14 text-center text-body text-ink">
              Nothing in the trail matches these filters.
            </p>
          )}

          {results.hasNextPage ? (
            <Button type="button" variant="outline" busy={results.isFetchingNextPage} onClick={() => void results.fetchNextPage()}>
              Older entries
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

function FilterSelect({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <label htmlFor={id}>
      <span className="sr-only">{label}</span>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "h-11 rounded-md border bg-surface px-3 text-caption font-semibold text-ink",
          value ? "border-highland/50" : "border-line",
        )}
      >
        {options.map(([v, name]) => (
          <option key={v || "all"} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

function DateField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="inline-flex h-11 items-center gap-2 rounded-md border border-line bg-surface px-3 text-caption font-semibold text-ink">
      <span className="text-ink-muted">{label}</span>
      <input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} className="bg-transparent" />
    </label>
  );
}
