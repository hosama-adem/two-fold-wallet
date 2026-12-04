"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Inbox, Plus, Stamp } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmDialog } from "@/components/review/confirm-dialog";
import { useStaff } from "@/components/shell/use-staff";
import { Badge, Button, PageHeader } from "@/components/ui";
import { decideAdjustment, listAdjustments, type Adjustment } from "@/lib/api";
import { canDecide, columnBalance } from "@/lib/adjustments";
import { formatDateTime, formatETB, shortId } from "@/lib/format";
import { accountLabel } from "@/lib/ledger";
import { describeProblem } from "@/lib/problem";
import type { Decision } from "@/lib/review";
import { cn } from "@/lib/utils";

type Queue = "pending" | "decided";
type Pending = { item: Adjustment; decision: Decision };

export default function AdjustmentsPage() {
  const { data: me } = useStaff();
  const queryClient = useQueryClient();
  const canSee =
    (me?.permissions.includes("adjustments.draft") || me?.permissions.includes("adjustments.approve")) ?? false;
  const canDraft = me?.permissions.includes("adjustments.draft") ?? false;
  const canApprove = me?.permissions.includes("adjustments.approve") ?? false;
  const [queue, setQueue] = useState<Queue>("pending");
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const waiting = useQuery({
    queryKey: ["adjustments", "pending"],
    queryFn: () => listAdjustments("pending"),
    enabled: canSee,
  });
  const approved = useQuery({
    queryKey: ["adjustments", "approved"],
    queryFn: () => listAdjustments("approved"),
    enabled: canSee && queue === "decided",
  });
  const rejected = useQuery({
    queryKey: ["adjustments", "rejected"],
    queryFn: () => listAdjustments("rejected"),
    enabled: canSee && queue === "decided",
  });

  const decided = [...(approved.data ?? []), ...(rejected.data ?? [])].sort((a, b) =>
    (b.decided_at ?? "").localeCompare(a.decided_at ?? ""),
  );
  const current = queue === "pending" ? waiting : { ...approved, data: decided, isPending: approved.isPending || rejected.isPending, error: approved.error ?? rejected.error };

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["adjustments"] });
  }

  async function confirm(reason: string) {
    if (!pending || pending.decision.kind === "freeze" || pending.decision.kind === "unfreeze") return;
    if (pending.decision.kind !== "post-adjustment" && pending.decision.kind !== "reject-adjustment") return;
    const approve = pending.decision.kind === "post-adjustment";
    const out = await decideAdjustment(pending.item.id, approve, reason);
    setNotice(
      approve
        ? `Posted ${formatETB(out.adjustment.amount_minor)}. The journal is on the books. Audit entry ••${shortId(out.audit_id)}.`
        : `Rejected. Nothing was posted. Audit entry ••${shortId(out.audit_id)}.`,
    );
    refresh();
  }

  if (!me) return null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Adjustments" title="Two people, one journal">
        A correction is a draft until someone else approves it. Approval posts a balanced journal. Nobody edits a
        balance by hand, and the person who wrote the draft cannot be the person who posts it.
      </PageHeader>

      {!canSee ? (
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot draft or decide adjustments.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Queue" className="inline-flex rounded-md border border-line bg-surface p-1">
              {(
                [
                  ["pending", "Waiting"],
                  ["decided", "Decided"],
                ] as const
              ).map(([q, label]) => (
                <button
                  key={q}
                  role="tab"
                  type="button"
                  aria-selected={queue === q}
                  onClick={() => setQueue(q)}
                  className={cn(
                    "inline-flex h-9 items-center gap-2 rounded-sm px-4 text-caption font-semibold transition-colors",
                    queue === q ? "bg-highland text-white" : "text-ink-muted hover:text-ink",
                  )}
                >
                  {label}
                  {q === "pending" && waiting.data ? (
                    <span
                      className={cn(
                        "rounded-full px-1.5 font-mono text-[0.6875rem]",
                        queue === q ? "bg-white/20" : "bg-copper/15 text-copper-ink",
                      )}
                    >
                      {waiting.data.length}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            {canDraft ? (
              <Link
                href="/adjustments/new"
                className="inline-flex h-11 items-center gap-2 rounded-md bg-highland px-5 text-body font-semibold text-white hover:bg-highland-deep"
              >
                <Plus aria-hidden className="h-4 w-4" />
                New adjustment
              </Link>
            ) : null}
          </div>

          {notice ? (
            <p role="status" className="flex items-center gap-2.5 rounded-md border border-success/30 bg-success/5 px-4 py-3 text-caption text-ink">
              <CircleCheck aria-hidden className="h-4 w-4 text-success" />
              {notice}
            </p>
          ) : null}

          {current.error ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-6 text-body text-danger">
              {describeProblem(current.error).message}
            </p>
          ) : current.isPending ? (
            <div aria-busy="true" className="space-y-4">
              <span className="sr-only" role="status">
                Loading adjustments…
              </span>
              {[0, 1].map((i) => (
                <div key={i} className="h-48 animate-pulse rounded-lg bg-ink/[0.05]" />
              ))}
            </div>
          ) : current.data && current.data.length > 0 ? (
            <ul className="space-y-4">
              {current.data.map((item) => (
                <li key={item.id}>
                  <AdjustmentCard
                    item={item}
                    mine={!canDecide(me.id, item.created_by.id)}
                    canApprove={canApprove && item.status === "pending"}
                    onApprove={() => {
                      setNotice(null);
                      setPending({ item, decision: { kind: "post-adjustment", amount: formatETB(item.amount_minor) } });
                    }}
                    onReject={() => {
                      setNotice(null);
                      setPending({ item, decision: { kind: "reject-adjustment", amount: formatETB(item.amount_minor) } });
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line bg-surface px-6 py-14 text-center">
              <Inbox aria-hidden className="h-8 w-8 text-ink-muted" />
              <p className="text-body font-semibold text-ink">
                {queue === "pending" ? "Nothing is waiting. The books are quiet." : "No decisions yet."}
              </p>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        decision={pending?.decision ?? null}
        onConfirm={confirm}
        onStale={refresh}
        onClose={() => setPending(null)}
        reasonPlaceholder={
          pending?.decision.kind === "reject-adjustment"
            ? "What is wrong with this draft, so the author can write a better one."
            : "What you checked: the evidence, the accounts, and that the two columns match."
        }
      />
    </div>
  );
}

function AdjustmentCard({
  item,
  mine,
  canApprove,
  onApprove,
  onReject,
}: {
  item: Adjustment;
  mine: boolean;
  canApprove: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const sums = columnBalance(item.lines);
  return (
    <article className="overflow-hidden rounded-lg border border-line bg-surface">
      <header className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Stamp aria-hidden className="h-4 w-4 text-highland" />
            <h2 className="text-headline text-ink">{formatETB(item.amount_minor)}</h2>
            <Badge tone={item.status === "approved" ? "good" : item.status === "rejected" ? "bad" : "brand"}>
              {item.status === "pending" ? "Waiting" : item.status === "approved" ? "Posted" : "Rejected"}
            </Badge>
          </div>
          <p className="text-body text-ink">{item.reason}</p>
          <p className="text-caption text-ink-muted">
            Drafted by {item.created_by.display_name} · {formatDateTime(item.created_at)}
            {item.decided_by && item.decided_at
              ? ` · ${item.status === "approved" ? "posted" : "rejected"} by ${item.decided_by.display_name} · ${formatDateTime(item.decided_at)}`
              : ""}
          </p>
        </div>
        <p className="font-mono text-caption text-ink-muted">••{shortId(item.id)}</p>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-left text-caption">
          <caption className="sr-only">Draft lines. Debits minus credits should be zero.</caption>
          <thead>
            <tr className="border-b border-line text-[0.7rem] uppercase tracking-[0.14em] text-ink-muted">
              <th scope="col" className="px-5 py-2.5 font-semibold">Account</th>
              <th scope="col" className="w-36 px-4 py-2.5 text-right font-semibold">Debit</th>
              <th scope="col" className="w-36 border-l border-line px-4 py-2.5 text-right font-semibold">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {item.lines.map((line, i) => (
              <tr key={`${line.account.id}-${i}`}>
                <th scope="row" className="px-5 py-3 font-normal">
                  <span className="block font-semibold text-ink">{accountLabel(line.account)}</span>
                  <span className="font-mono text-[0.7rem] text-ink-muted">{line.account.code}</span>
                </th>
                <td className="px-4 py-3 text-right font-mono text-body text-ink">
                  {line.direction === "debit" ? formatETB(line.amount_minor) : ""}
                </td>
                <td className="border-l border-line px-4 py-3 text-right font-mono text-body text-ink">
                  {line.direction === "credit" ? formatETB(line.amount_minor) : ""}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line bg-ink/[0.02] font-semibold">
              <th scope="row" className="px-5 py-3 text-left text-caption text-ink-muted">
                Debits − credits = {formatETB(sums.difference)}
              </th>
              <td className="px-4 py-3 text-right font-mono text-ink">{formatETB(sums.debit)}</td>
              <td className="border-l border-line px-4 py-3 text-right font-mono text-ink">{formatETB(sums.credit)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <footer className="flex flex-col gap-3 border-t border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1 text-caption text-ink-muted">
          {item.evidence_url ? (
            <a href={item.evidence_url} target="_blank" rel="noreferrer" className="text-highland underline-offset-4 hover:underline">
              Evidence
            </a>
          ) : (
            <span>No evidence link</span>
          )}
          {item.decision_reason ? <p className="text-ink">Decision: {item.decision_reason}</p> : null}
          {item.transaction_id ? (
            <Link href={`/transactions/${item.transaction_id}`} className="block text-highland underline-offset-4 hover:underline">
              Open the journal
            </Link>
          ) : null}
        </div>
        {item.status === "pending" && canApprove ? (
          mine ? (
            <p className="max-w-sm text-caption text-ink">You drafted this. Someone else has to approve or reject it.</p>
          ) : (
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onReject}>
                Reject
              </Button>
              <Button type="button" onClick={onApprove}>
                Approve and post
              </Button>
            </div>
          )
        ) : null}
      </footer>
    </article>
  );
}
