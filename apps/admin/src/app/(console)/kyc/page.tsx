"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleCheck, FileText, Inbox, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmDialog } from "@/components/review/confirm-dialog";
import { useStaff } from "@/components/shell/use-staff";
import { Badge, Button, PageHeader } from "@/components/ui";
import { decideKyc, listKyc, type KycItem, type KycQueue } from "@/lib/api";
import { fieldLabel } from "@/lib/customers";
import { formatDateTime, formatLimit, formatPhone, shortId, tierLabel } from "@/lib/format";
import { describeProblem } from "@/lib/problem";
import type { Decision } from "@/lib/review";
import { cn } from "@/lib/utils";

type Pending = { item: KycItem; decision: Decision };

export default function KycPage() {
  const { data: me } = useStaff();
  const queryClient = useQueryClient();
  const allowed = me?.permissions.includes("kyc.review") ?? false;
  const [queue, setQueue] = useState<KycQueue>("waiting");
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const waiting = useQuery({ queryKey: ["kyc", "waiting"], queryFn: () => listKyc("waiting"), enabled: allowed });
  const decided = useQuery({
    queryKey: ["kyc", "decided"],
    queryFn: () => listKyc("decided"),
    enabled: allowed && queue === "decided",
  });
  const current = queue === "waiting" ? waiting : decided;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["kyc"] });
    void queryClient.invalidateQueries({ queryKey: ["customer"] });
  }

  async function confirm(reason: string) {
    if (!pending) return;
    const approve = pending.decision.kind === "approve";
    const out = await decideKyc(pending.item.id, approve, reason);
    setNotice(
      approve
        ? `${pending.item.applicant.display_name} is now on ${tierLabel(out.tier_after)}. Audit entry ••${shortId(out.audit_id)}.`
        : `${pending.item.applicant.display_name}'s application was rejected. Audit entry ••${shortId(out.audit_id)}.`,
    );
    refresh();
  }

  if (!me) return null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="KYC review" title="Who is waiting to be verified">
        Oldest first. Approving raises the tier straight away; rejecting leaves it where it is. Both need a reason.
      </PageHeader>

      {!allowed ? (
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot review KYC applications.
        </p>
      ) : (
        <>
          <div role="tablist" aria-label="Queue" className="inline-flex rounded-md border border-line bg-surface p-1">
            {(["waiting", "decided"] as const).map((q) => (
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
                {q === "waiting" ? "Waiting" : "Decided"}
                {q === "waiting" && waiting.data ? (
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

          {notice ? (
            <p
              role="status"
              className="flex items-center gap-2.5 rounded-md border border-success/30 bg-success/5 px-4 py-3 text-caption text-ink"
            >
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
                Loading applications…
              </span>
              {[0, 1].map((i) => (
                <div key={i} className="h-56 animate-pulse rounded-lg bg-ink/[0.05]" />
              ))}
            </div>
          ) : current.data && current.data.length > 0 ? (
            <ul className="space-y-4">
              {current.data.map((item) => (
                <li key={item.id}>
                  <KycCard
                    item={item}
                    onApprove={() => {
                      setNotice(null);
                      setPending({
                        item,
                        decision: {
                          kind: "approve",
                          name: item.applicant.display_name,
                          currentTier: item.current_tier,
                          targetTier: item.target_tier,
                          limits: item.target_limits,
                        },
                      });
                    }}
                    onReject={() => {
                      setNotice(null);
                      setPending({
                        item,
                        decision: {
                          kind: "reject",
                          name: item.applicant.display_name,
                          currentTier: item.current_tier,
                          targetTier: item.target_tier,
                        },
                      });
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line bg-surface px-6 py-14 text-center">
              <Inbox aria-hidden className="h-8 w-8 text-ink-muted" />
              <p className="text-body font-semibold text-ink">
                {queue === "waiting" ? "Nobody is waiting. The queue is clear." : "No decisions yet."}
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
          pending?.decision.kind === "reject"
            ? "What did not match, so they can fix it and apply again."
            : "What you checked: ID against the photo, the registry, the licence."
        }
      />
    </div>
  );
}

function KycCard({ item, onApprove, onReject }: { item: KycItem; onApprove: () => void; onReject: () => void }) {
  const data = Object.entries(item.data ?? {}).filter(([, v]) => typeof v === "string" || typeof v === "number");
  const waiting = item.status === "submitted";
  const l = item.target_limits;
  return (
    <article className="overflow-hidden rounded-lg border border-line bg-surface">
      <header className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link
            href={`/customers/${item.applicant.id}`}
            className="text-headline text-ink underline-offset-4 hover:text-highland hover:underline"
          >
            {item.applicant.display_name}
          </Link>
          <p className="text-caption text-ink-muted">
            <span className="font-mono">{formatPhone(item.applicant.phone)}</span> · sent {formatDateTime(item.created_at)}
          </p>
        </div>
        <div className="flex items-center gap-2 text-caption font-semibold">
          <Badge>{tierLabel(item.current_tier)}</Badge>
          <ArrowRight aria-label="to" className="h-4 w-4 text-ink-muted" />
          <Badge tone="brand">{tierLabel(item.target_tier)}</Badge>
        </div>
      </header>

      <div className="grid gap-6 px-5 py-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {data.map(([k, v]) => (
              <div key={k}>
                <dt className="text-caption text-ink-muted">{fieldLabel(k)}</dt>
                <dd className="break-words text-body font-semibold text-ink">{String(v)}</dd>
              </div>
            ))}
          </dl>
          {item.document_keys.length > 0 ? (
            <div>
              <p className="text-caption text-ink-muted">Documents</p>
              <ul className="mt-1.5 flex flex-wrap gap-2">
                {item.document_keys.map((key) => (
                  <li
                    key={key}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-line px-2 py-1 font-mono text-[0.75rem] text-ink"
                  >
                    <FileText aria-hidden className="h-3.5 w-3.5 text-ink-muted" />
                    {key.split("/").pop()}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="rounded-md bg-highland/[0.04] p-4">
          <p className="text-caption font-semibold text-highland">{tierLabel(item.target_tier)} unlocks</p>
          <dl className="mt-3 space-y-2 text-caption">
            {[
              ["Per transfer", formatLimit(l.per_txn_minor)],
              ["Per day", formatLimit(l.daily_minor)],
              ["Per month", formatLimit(l.monthly_minor)],
              ["Balance cap", formatLimit(l.max_balance_minor)],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="font-mono font-semibold text-ink">{value}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4">
              <dt className="text-ink-muted">Cash-out</dt>
              <dd className={cn("font-semibold", l.can_withdraw ? "text-success" : "text-ink-muted")}>
                {l.can_withdraw ? "Allowed" : "Off"}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <footer className="flex flex-col gap-3 border-t border-line bg-paper/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        {waiting ? (
          <>
            <p className="text-caption text-ink-muted">Check the ID against the documents before deciding.</p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onReject} className="text-danger">
                <X aria-hidden className="h-4 w-4" />
                Reject
              </Button>
              <Button onClick={onApprove}>
                <Check aria-hidden className="h-4 w-4" />
                Approve
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-caption">
              <Badge tone={item.status === "approved" ? "good" : "bad"}>
                {item.status === "approved" ? "Approved" : "Rejected"}
              </Badge>
              <span className="text-ink-muted">
                {item.reviewer_name ? `by ${item.reviewer_name}` : ""}
                {item.reviewed_at ? ` · ${formatDateTime(item.reviewed_at)}` : ""}
              </span>
            </p>
            {item.reason ? <p className="text-caption text-ink">“{item.reason}”</p> : null}
          </div>
        )}
      </footer>
    </article>
  );
}
