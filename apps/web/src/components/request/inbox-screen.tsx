"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { MoneyText } from "@/components/money/money-text";
import { SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { RequestStatusChip } from "@/components/request/request-status-chip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRequests } from "@/hooks/use-requests";
import { ApiError } from "@/lib/api/problem";
import { formatRelativeTime } from "@/lib/relative-time";
import { buildPayHref, buildRequestsHref, parseRequestBox, type RequestBox } from "@/lib/request/query";
import { formatRequestExpiry, type MoneyRequest } from "@/lib/request/status";
import { cn } from "@/lib/utils";

const BOXES: { id: RequestBox; label: string }[] = [
  { id: "incoming", label: "Incoming" },
  { id: "outgoing", label: "Outgoing" },
];

export function InboxScreen() {
  const params = useSearchParams();
  const box = parseRequestBox(params.get("box"));
  const search = params.toString();
  const nextPath = search ? `/requests?${search}` : "/requests";
  const { ready, isAuthenticated } = useSessionGate();
  const list = useRequests(box, ready && isAuthenticated);

  if (!ready) return <InboxSkeleton />;
  if (!isAuthenticated) return <SignInGate title="Requests" next={nextPath} />;

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-3">
        <h1 className="font-display text-title text-ink">Requests</h1>
        <Link href="/request" className="text-caption font-semibold text-highland">
          Ask for money
        </Link>
      </div>

      <nav aria-label="Request lists" className="grid grid-cols-2 gap-2">
        {BOXES.map((item) => {
          const selected = box === item.id;
          return (
            <Link
              key={item.id}
              href={buildRequestsHref(item.id)}
              aria-current={selected ? "page" : undefined}
              className={cn(
                "flex h-11 items-center justify-center rounded-md text-caption font-semibold",
                selected
                  ? "bg-highland text-primary-foreground"
                  : "border border-line bg-surface text-ink",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      {list.isError ? (
        <section className="space-y-3" role="alert">
          <h2 className="font-display text-headline text-ink">Couldn’t load requests</h2>
          <p className="text-body text-ink-muted">{errorMessage(list.error)}</p>
          <Button type="button" variant="outline" onClick={() => void list.refetch()}>
            Try again
          </Button>
        </section>
      ) : list.isLoading && !list.data ? (
        <InboxSkeleton />
      ) : (list.data?.items.length ?? 0) === 0 ? (
        <EmptyBox box={box} />
      ) : (
        <ul className="space-y-2">
          {list.data?.items.map((item) => (
            <li key={item.id}>
              <RequestRow item={item} box={box} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestRow({ item, box }: { item: MoneyRequest; box: RequestBox }) {
  const expiry = item.status === "pending" ? formatRequestExpiry(item.expires_at) : "";
  return (
    <Link
      href={buildPayHref(item.id, { box, step: "view" })}
      className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span className="min-w-0">
        <span className="block truncate font-semibold text-ink">{item.counterparty.display_name}</span>
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <RequestStatusChip status={item.status} />
          <span className="text-caption text-ink-muted">{formatRelativeTime(item.created_at)}</span>
        </span>
        {expiry ? <span className="mt-1 block text-caption text-ink-muted">Expires {expiry}</span> : null}
      </span>
      <MoneyText minor={item.amount_minor} currency={item.currency} className="shrink-0 text-body font-semibold text-ink" />
    </Link>
  );
}

function EmptyBox({ box }: { box: RequestBox }) {
  if (box === "outgoing") {
    return (
      <section className="space-y-3 rounded-xl border border-dashed border-line px-4 py-6">
        <h2 className="font-display text-headline text-ink">You have not asked anyone yet.</h2>
        <p className="text-body text-ink-muted">A request stays here until they pay, decline, or it expires.</p>
        <Link
          href="/request"
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Ask for money
        </Link>
      </section>
    );
  }
  return (
    <section className="space-y-2 rounded-xl border border-dashed border-line px-4 py-6">
      <h2 className="font-display text-headline text-ink">No one is asking yet.</h2>
      <p className="text-body text-ink-muted">When someone asks you for money, it shows up here.</p>
    </section>
  );
}

function InboxSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading requests">
      <Skeleton className="h-8 w-36" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.problem.detail || err.problem.title || "Twofold did not answer.";
  return "Twofold did not answer.";
}
