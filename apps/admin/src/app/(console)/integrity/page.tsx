"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CircleX, Landmark, Play, Scale } from "lucide-react";

import { useStaff } from "@/components/shell/use-staff";
import { Badge, Button, FormError, PageHeader, Panel } from "@/components/ui";
import {
  getIntegrity,
  runCheck,
  type IntegrityKind,
  type IntegrityOverview,
  type IntegrityReport,
  type IntegrityReportSummary,
} from "@/lib/api";
import { formatAgo, formatDateTime, shortId } from "@/lib/format";
import { MISMATCH_LABEL, mismatchDetail } from "@/lib/ledger";
import { describeProblem } from "@/lib/problem";
import { cn } from "@/lib/utils";

const CHECK = {
  drift: {
    title: "Ledger drift",
    icon: Scale,
    question: "Does every balance equal the sum of its postings, and do all debits equal all credits?",
    counted: "accounts",
  },
  settlement: {
    title: "Provider settlement",
    icon: Landmark,
    question: "Does the provider’s daily file match the payments in our books?",
    counted: "payments",
  },
} as const;

export default function IntegrityPage() {
  const { data: me } = useStaff();
  const queryClient = useQueryClient();
  const allowed = me?.permissions.includes("reports.read") ?? false;
  const overview = useQuery({ queryKey: ["integrity"], queryFn: getIntegrity, enabled: allowed });
  const run = useMutation({
    mutationFn: runCheck,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["integrity"] }),
  });

  if (!me) return null;
  if (!allowed) {
    return (
      <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
        Your role cannot read integrity reports.
      </p>
    );
  }

  const data = overview.data;
  const latest = data ? [data.drift, data.settlement].filter((r): r is IntegrityReport => r !== null) : [];
  const allOk = latest.length > 0 && latest.every((r) => r.status === "ok");

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Integrity" title="Do the books still balance?">
        Two checks run every night and only ever write a report. They never change a balance: a mismatch is for a
        person to look into.
      </PageHeader>

      {overview.error ? (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-6 text-body text-danger">
          {describeProblem(overview.error).message}
        </p>
      ) : !data ? (
        <div aria-busy="true" className="grid gap-5 lg:grid-cols-2">
          <span className="sr-only" role="status">
            Loading reports…
          </span>
          <div className="h-64 animate-pulse rounded-lg bg-ink/[0.05]" />
          <div className="h-64 animate-pulse rounded-lg bg-ink/[0.05]" />
        </div>
      ) : (
        <>
          <Verdict ok={allOk} empty={latest.length === 0} />

          {run.data ? (
            <p
              role="status"
              className="flex items-center gap-2.5 rounded-md border border-success/30 bg-success/5 px-4 py-3 text-caption text-ink"
            >
              <CircleCheck aria-hidden className="h-4 w-4 text-success" />
              {CHECK[run.data.report.kind].title} finished: {statusWords(run.data.report)}. Audit entry ••
              {shortId(run.data.audit_id)}.
            </p>
          ) : null}
          <FormError message={run.error ? describeProblem(run.error).message : null} />

          <div className="grid gap-5 lg:grid-cols-2">
            {(["drift", "settlement"] as const).map((kind) => (
              <CheckCard
                key={kind}
                kind={kind}
                report={data[kind]}
                runnable={data.runnable.includes(kind)}
                running={run.isPending && run.variables === kind}
                disabled={run.isPending}
                onRun={() => run.mutate(kind)}
              />
            ))}
          </div>

          <History reports={data.recent} />
        </>
      )}
    </div>
  );
}

function Verdict({ ok, empty }: { ok: boolean; empty: boolean }) {
  if (empty) {
    return (
      <p className="rounded-lg border border-dashed border-line bg-surface px-6 py-5 text-body text-ink-muted">
        No check has run yet. Run one below, or wait for tonight’s.
      </p>
    );
  }
  return (
    <div
      className={cn(
        "flex items-center gap-4 rounded-lg border px-6 py-5",
        ok ? "border-success/30 bg-success/[0.06]" : "border-danger/30 bg-danger/[0.06]",
      )}
    >
      <span
        className={cn(
          "flex h-12 w-12 shrink-0 items-center justify-center rounded-full",
          ok ? "bg-success/15 text-success" : "bg-danger/15 text-danger",
        )}
      >
        {ok ? <CircleCheck aria-hidden className="h-6 w-6" /> : <CircleAlert aria-hidden className="h-6 w-6" />}
      </span>
      <div>
        <p className="font-display text-title text-ink">{ok ? "Yes. Both checks came back clean." : "Not right now."}</p>
        <p className="text-caption text-ink-muted">
          {ok
            ? "Every balance matches its postings, and the provider agrees with our books."
            : "The latest run of at least one check found something. The lines below say what."}
        </p>
      </div>
    </div>
  );
}

function CheckCard({
  kind,
  report: r,
  runnable,
  running,
  disabled,
  onRun,
}: {
  kind: IntegrityKind;
  report: IntegrityReport | null;
  runnable: boolean;
  running: boolean;
  disabled: boolean;
  onRun: () => void;
}) {
  const c = CHECK[kind];
  const Icon = c.icon;
  return (
    <Panel
      className={cn(r?.status === "ok" ? "" : r ? "border-danger/40" : "")}
      title={
        <span className="flex items-center gap-2">
          <Icon aria-hidden className="h-5 w-5 text-highland" />
          {c.title}
        </span>
      }
      action={
        runnable ? (
          <Button variant="outline" className="h-9 px-3" busy={running} disabled={disabled} onClick={onRun}>
            <Play aria-hidden className="h-3.5 w-3.5" />
            {running ? "Running…" : "Run now"}
          </Button>
        ) : (
          <span className="text-caption text-ink-muted">Nightly only</span>
        )
      }
    >
      <div className="space-y-4 p-5">
        <p className="text-caption text-ink-muted">{c.question}</p>
        {r ? (
          <>
            <div className="flex items-center gap-3">
              <StatusMark status={r.status} />
              <div>
                <p className="text-headline text-ink">{statusWords(r)}</p>
                <p className="text-caption text-ink-muted">
                  <time dateTime={r.finished_at} title={formatDateTime(r.finished_at)}>
                    {formatAgo(r.finished_at)}
                  </time>
                  {" · "}
                  {r.accounts_checked.toLocaleString("en-US")} {c.counted} checked
                  {r.report_date ? ` · day of ${r.report_date}` : ""}
                  {r.provider ? ` · ${r.provider}` : ""}
                </p>
              </div>
            </div>
            {r.mismatches.length > 0 ? (
              <ul className="divide-y divide-line overflow-hidden rounded-md border border-line">
                {r.mismatches.slice(0, 8).map((m, i) => (
                  <li key={i} className="space-y-0.5 px-4 py-2.5 text-caption">
                    <p className="font-semibold text-ink">{MISMATCH_LABEL[m.type]}</p>
                    <p className="break-all font-mono text-[0.75rem] text-ink-muted">{mismatchDetail(m)}</p>
                  </li>
                ))}
                {r.mismatches.length > 8 ? (
                  <li className="px-4 py-2.5 text-caption text-ink-muted">
                    And {r.mismatches.length - 8} more in report ••{shortId(r.id)}.
                  </li>
                ) : null}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-body text-ink-muted">Has not run yet.</p>
        )}
      </div>
    </Panel>
  );
}

function History({ reports }: { reports: IntegrityOverview["recent"] }) {
  return (
    <Panel title="Recent runs" action={<span className="text-caption text-ink-muted">Last {reports.length}</span>}>
      {reports.length === 0 ? (
        <p className="px-5 py-6 text-caption text-ink-muted">Nothing yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-caption">
            <thead>
              <tr className="border-b border-line text-[0.7rem] uppercase tracking-[0.14em] text-ink-muted">
                <th scope="col" className="px-5 py-2.5 font-semibold">
                  Check
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Result
                </th>
                <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                  Checked
                </th>
                <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                  Took
                </th>
                <th scope="col" className="px-5 py-2.5 text-right font-semibold">
                  Finished
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {reports.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-2.5 font-semibold text-ink">{CHECK[r.kind].title}</td>
                  <td className="px-4 py-2.5">
                    <Badge tone={r.status === "ok" ? "good" : r.status === "mismatch" ? "warn" : "bad"}>
                      {statusWords(r)}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink">{r.accounts_checked.toLocaleString("en-US")}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink-muted">{took(r)}</td>
                  <td className="px-5 py-2.5 text-right text-ink-muted">{formatDateTime(r.finished_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function StatusMark({ status }: { status: IntegrityReport["status"] }) {
  const Icon = status === "ok" ? CircleCheck : status === "mismatch" ? CircleAlert : CircleX;
  return (
    <span
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
        status === "ok" && "bg-success/15 text-success",
        status === "mismatch" && "bg-warning/15 text-warning",
        status === "error" && "bg-danger/15 text-danger",
      )}
    >
      <Icon aria-hidden className="h-5 w-5" />
    </span>
  );
}

function statusWords(r: IntegrityReportSummary): string {
  if (r.status === "ok") return "All clear";
  if (r.status === "error") return "Could not finish";
  return r.mismatch_count === 1 ? "1 mismatch" : `${r.mismatch_count} mismatches`;
}

function took(r: IntegrityReportSummary): string {
  const ms = new Date(r.finished_at).getTime() - new Date(r.started_at).getTime();
  return ms < 1000 ? `${Math.max(ms, 0)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
