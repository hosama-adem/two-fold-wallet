"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Search, Snowflake } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { Avatar } from "@/components/customers/avatar";
import { useStaff } from "@/components/shell/use-staff";
import { Badge, PageHeader } from "@/components/ui";
import { searchCustomers, type CustomerSummary } from "@/lib/api";
import { CUSTOMER_STATUS, customerStatusTone } from "@/lib/customers";
import { formatDate, formatPhone, tierLabel } from "@/lib/format";
import { describeProblem } from "@/lib/problem";

export default function CustomersPage() {
  return (
    <Suspense fallback={null}>
      <Customers />
    </Suspense>
  );
}

function Customers() {
  const { data: me } = useStaff();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlQuery = params.get("q") ?? "";
  const [text, setText] = useState(urlQuery);
  const [query, setQuery] = useState(urlQuery);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = text.trim();
      if (next.length === 1) return;
      setQuery(next);
      router.replace(next ? `${pathname}?q=${encodeURIComponent(next)}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(t);
  }, [text, pathname, router]);

  const allowed = me?.permissions.includes("users.read") ?? false;
  const { data, isPending, isFetching, error } = useQuery({
    queryKey: ["customers", "search", query],
    queryFn: () => searchCustomers(query),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });

  if (!me) return null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Customers" title="Find a person">
        Search by name, @handle, any part of a phone number, or customer ID.
      </PageHeader>

      {!allowed ? (
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot look up customers.
        </p>
      ) : (
        <>
          <form role="search" onSubmit={(e) => e.preventDefault()} className="relative">
            <label htmlFor="customer-search" className="sr-only">
              Search customers
            </label>
            <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-muted" />
            <input
              id="customer-search"
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Abebe, @abebe, 0911 22 33 44, or an ID"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              className="h-14 w-full rounded-lg border border-line bg-surface pl-12 pr-28 text-body text-ink shadow-sm placeholder:text-ink-muted"
            />
            <span
              aria-live="polite"
              className="absolute right-4 top-1/2 -translate-y-1/2 font-mono text-[0.75rem] uppercase tracking-wider text-ink-muted"
            >
              {isFetching ? "Searching…" : data ? `${data.length} found` : ""}
            </span>
          </form>

          {error ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-6 text-body text-danger">
              {describeProblem(error).message}
            </p>
          ) : (
            <section aria-label={query ? `Results for ${query}` : "Newest customers"} className="space-y-3">
              <h2 className="font-mono text-caption uppercase tracking-[0.2em] text-ink-muted">
                {query ? `Results for “${query}”` : "Newest sign-ups"}
              </h2>
              {isPending ? (
                <ResultSkeleton />
              ) : data && data.length > 0 ? (
                <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
                  {data.map((c) => (
                    <ResultRow key={c.id} customer={c} />
                  ))}
                </ul>
              ) : (
                <div className="rounded-lg border border-dashed border-line bg-surface px-6 py-10 text-center">
                  <p className="text-body font-semibold text-ink">Nobody matches “{query}”.</p>
                  <p className="mt-1 text-caption text-ink-muted">
                    Try fewer letters, the last four digits of their phone, or their customer ID.
                  </p>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function ResultRow({ customer: c }: { customer: CustomerSummary }) {
  return (
    <li>
      <Link
        href={`/customers/${c.id}`}
        className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-highland/[0.03]"
      >
        <Avatar name={c.display_name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink group-hover:text-highland">{c.display_name}</p>
          <p className="truncate text-caption text-ink-muted">
            <span className="font-mono">{formatPhone(c.phone)}</span>
            {c.handle ? <span> · @{c.handle}</span> : null}
          </p>
        </div>
        <div className="hidden flex-wrap items-center justify-end gap-2 sm:flex">
          {c.frozen ? (
            <Badge tone="bad" icon={<Snowflake aria-hidden className="h-3.5 w-3.5" />}>
              Frozen
            </Badge>
          ) : null}
          <Badge tone={customerStatusTone(c.status)}>{CUSTOMER_STATUS[c.status]}</Badge>
          <Badge tone="brand">{tierLabel(c.kyc_tier)}</Badge>
        </div>
        <span className="hidden w-24 text-right text-caption text-ink-muted md:block">{formatDate(c.created_at)}</span>
        <ChevronRight aria-hidden className="h-4 w-4 text-ink-muted transition-transform group-hover:translate-x-0.5" />
      </Link>
    </li>
  );
}

function ResultSkeleton() {
  return (
    <ul aria-hidden className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="flex items-center gap-4 px-5 py-4">
          <span className="h-10 w-10 animate-pulse rounded-full bg-ink/[0.06]" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-40 animate-pulse rounded bg-ink/[0.06]" />
            <span className="block h-3 w-28 animate-pulse rounded bg-ink/[0.04]" />
          </span>
        </li>
      ))}
    </ul>
  );
}
