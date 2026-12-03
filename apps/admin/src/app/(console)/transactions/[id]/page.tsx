"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, Landmark, Scale, UserRound } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { JournalCard } from "@/components/ledger/journal-card";
import { useStaff } from "@/components/shell/use-staff";
import { Badge, Panel } from "@/components/ui";
import { getTransaction, type ProviderPayment, type TransactionDetail } from "@/lib/api";
import { formatDateTime, formatETB } from "@/lib/format";
import { addsUp, describeTransaction, KIND_LABEL, STATUS_LABEL, statusTone } from "@/lib/ledger";
import { ApiError, describeProblem } from "@/lib/problem";
import { cn } from "@/lib/utils";

export default function TransactionPage() {
  const { id } = useParams<{ id: string }>();
  const { data: me } = useStaff();
  const allowed = me?.permissions.includes("ledger.read") ?? false;
  const detail = useQuery({ queryKey: ["transaction", id], queryFn: () => getTransaction(id), enabled: allowed });

  if (!me) return null;
  if (!allowed) {
    return (
      <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
        Your role cannot read the ledger.
      </p>
    );
  }
  if (detail.error) {
    const missing = detail.error instanceof ApiError && detail.error.status === 404;
    return (
      <div className="space-y-6">
        <BackLink />
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          {missing ? "No transaction has this ID." : describeProblem(detail.error).message}
        </p>
      </div>
    );
  }
  if (!detail.data) return <DetailSkeleton />;

  const { transaction: t, journals, provider_payment: payment } = detail.data;
  const balanced = journals.length > 0 && journals.every((j) => addsUp(j.lines));

  return (
    <div className="space-y-8">
      <BackLink />

      <header className="overflow-hidden rounded-lg border border-line bg-surface">
        <div className="flex flex-col gap-6 p-6 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">{KIND_LABEL[t.kind]}</Badge>
              <Badge tone={statusTone(t.status)}>{STATUS_LABEL[t.status]}</Badge>
            </div>
            <h1 className="break-all font-mono text-[1.75rem] font-semibold leading-tight tracking-tight text-ink">
              {t.reference}
            </h1>
            <p className="max-w-xl text-body text-ink">{describeTransaction(t)}</p>
            {t.note ? <p className="text-caption italic text-ink-muted">“{t.note}”</p> : null}
          </div>
          <div className="shrink-0 md:text-right">
            <p className="text-caption text-ink-muted">Amount</p>
            <p className="font-display text-[2.5rem] leading-none text-ink">{formatETB(t.amount_minor)}</p>
            <p className="mt-2 text-caption text-ink-muted">
              {t.fee_minor > 0 ? `Fee ${formatETB(t.fee_minor)}` : "No fee"}
            </p>
          </div>
        </div>
        <ol className="grid border-t border-line text-caption sm:grid-cols-3">
          <Moment label="Started" at={t.created_at} />
          <Moment label={t.status === "reversed" ? "Completed, then reversed" : "Completed"} at={t.completed_at} />
          <li className="flex items-center gap-2 border-t border-line px-6 py-3 sm:border-l sm:border-t-0">
            {balanced ? (
              <CircleCheck aria-hidden className="h-4 w-4 text-success" />
            ) : (
              <CircleAlert aria-hidden className="h-4 w-4 text-danger" />
            )}
            <span className={cn("font-semibold", balanced ? "text-success" : "text-danger")}>
              {journals.length === 0
                ? "Nothing booked yet"
                : balanced
                  ? `${journals.length === 1 ? "Journal balances" : `All ${journals.length} journals balance`}`
                  : "A journal does not balance"}
            </span>
          </li>
        </ol>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,2fr)]">
        <section aria-labelledby="books" className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="books" className="flex items-center gap-2 text-headline text-ink">
                <Scale aria-hidden className="h-5 w-5 text-highland" />
                Both sides of the book
              </h2>
              <p className="text-caption text-ink-muted">
                Every line is a debit or a credit. Add each column: the two totals are equal.
              </p>
            </div>
          </div>
          {journals.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line bg-surface px-6 py-8 text-center text-caption text-ink-muted">
              No journal has been posted. A pending payment books money only when it completes.
            </p>
          ) : (
            journals.map((j, i) => <JournalCard key={j.id} journal={j} index={i} />)
          )}
        </section>

        <aside className="space-y-6">
          <PartiesPanel detail={detail.data} />
          <ProviderPanel payment={payment} amount={t.amount_minor} kind={t.kind} />
        </aside>
      </div>
    </div>
  );
}

function Moment({ label, at }: { label: string; at: string | null }) {
  return (
    <li className="space-y-0.5 border-t border-line px-6 py-3 first:border-t-0 sm:border-l sm:border-t-0 sm:first:border-l-0">
      <p className="text-ink-muted">{label}</p>
      <p className="font-semibold text-ink">{at ? formatDateTime(at) : "Not yet"}</p>
    </li>
  );
}

function PartiesPanel({ detail: { transaction: t } }: { detail: TransactionDetail }) {
  const sides = [
    { label: "From", party: t.from },
    { label: "To", party: t.to },
  ];
  return (
    <Panel title="Who">
      <ul className="divide-y divide-line">
        {sides.map(({ label, party }) => (
          <li key={label} className="flex items-center gap-3 px-5 py-3.5">
            <span className="w-10 text-caption text-ink-muted">{label}</span>
            {party ? (
              <>
                <UserRound aria-hidden className="h-4 w-4 text-ink-muted" />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">{party.display_name}</span>
                <Link
                  href={`/transactions?user_id=${party.user_id}`}
                  className="inline-flex items-center gap-1 text-caption font-semibold text-highland hover:underline"
                >
                  All theirs
                  <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                </Link>
              </>
            ) : (
              <span className="flex items-center gap-2 text-caption text-ink-muted">
                <Landmark aria-hidden className="h-4 w-4" />
                Payment provider
              </span>
            )}
          </li>
        ))}
      </ul>
      {t.initiator ? (
        <p className="border-t border-line px-5 py-3 text-caption text-ink-muted">
          Started by <span className="font-semibold text-ink">{t.initiator.display_name}</span>
        </p>
      ) : null}
    </Panel>
  );
}

function ProviderPanel({
  payment: p,
  amount,
  kind,
}: {
  payment: ProviderPayment | null;
  amount: number;
  kind: TransactionDetail["transaction"]["kind"];
}) {
  if (!p) {
    return (
      <Panel title="Provider payment">
        <p className="px-5 py-5 text-caption text-ink-muted">
          {kind === "top_up" || kind === "cash_out"
            ? "No provider payment is linked yet."
            : "None. This payment moved between Twofold wallets and never touched a provider."}
        </p>
      </Panel>
    );
  }
  const sameAmount = p.amount_minor === amount;
  const rows: { label: string; value: React.ReactNode }[] = [
    { label: "Provider", value: <span className="capitalize">{p.provider}</span> },
    { label: "Direction", value: p.direction === "collection" ? "Money in (collection)" : "Money out (payout)" },
    { label: "Their reference", value: <span className="break-all font-mono text-[0.75rem]">{p.provider_ref}</span> },
    {
      label: "Their status",
      value: (
        <Badge tone={p.status === "succeeded" ? "good" : p.status === "pending" ? "brand" : "bad"}>
          {p.status.charAt(0).toUpperCase() + p.status.slice(1)}
        </Badge>
      ),
    },
    { label: "Amount", value: <span className="font-mono">{formatETB(p.amount_minor)}</span> },
    { label: "Last update", value: formatDateTime(p.updated_at) },
  ];
  return (
    <Panel title="Provider payment">
      <dl className="divide-y divide-line">
        {rows.map((r) => (
          <div key={r.label} className="flex items-start justify-between gap-4 px-5 py-3 text-caption">
            <dt className="text-ink-muted">{r.label}</dt>
            <dd className="text-right font-semibold text-ink">{r.value}</dd>
          </div>
        ))}
      </dl>
      <p
        className={cn(
          "flex items-center gap-2 border-t px-5 py-3 text-caption font-semibold",
          sameAmount ? "border-success/20 bg-success/[0.06] text-success" : "border-danger/20 bg-danger/[0.06] text-danger",
        )}
      >
        {sameAmount ? <CircleCheck aria-hidden className="h-4 w-4" /> : <CircleAlert aria-hidden className="h-4 w-4" />}
        {sameAmount ? "Same amount as our books" : "The provider’s amount differs from our books"}
      </p>
    </Panel>
  );
}

function BackLink() {
  return (
    <Link
      href="/transactions"
      className="inline-flex items-center gap-1.5 text-caption font-semibold text-ink-muted hover:text-ink"
    >
      <ArrowLeft aria-hidden className="h-4 w-4" />
      Transactions
    </Link>
  );
}

function DetailSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span className="sr-only" role="status">
        Loading transaction…
      </span>
      <div className="h-44 animate-pulse rounded-lg bg-ink/[0.05]" />
      <div className="grid gap-6 xl:grid-cols-[5fr_2fr]">
        <div className="h-64 animate-pulse rounded-lg bg-ink/[0.05]" />
        <div className="h-64 animate-pulse rounded-lg bg-ink/[0.05]" />
      </div>
    </div>
  );
}
