"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

import { ConfirmDialog } from "@/components/review/confirm-dialog";
import { useStaff } from "@/components/shell/use-staff";
import { Button } from "@/components/ui";
import { decideRiskFlag, getRiskFlag, type RiskFlagDetail } from "@/lib/api";
import { formatAgo, formatDateTime, formatETB, shortId } from "@/lib/format";
import { describeProblem } from "@/lib/problem";
import { ruleLabel } from "@/lib/risk";
import type { Decision } from "@/lib/review";
import { cn } from "@/lib/utils";

type Pending = { release: boolean; decision: Decision };

export default function RiskFlagPage() {
  const { id } = useParams<{ id: string }>();
  const { data: me } = useStaff();
  const allowed = me?.permissions.includes("risk.review") ?? false;
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const flag = useQuery({
    queryKey: ["risk", "flag", id],
    queryFn: () => getRiskFlag(id),
    enabled: allowed,
  });

  if (!me) return null;

  async function confirm(reason: string) {
    if (!pending) return;
    const out = await decideRiskFlag(id, pending.release, reason);
    const done =
      out.effect === "completed"
        ? "Released. The payment completed once."
        : out.effect === "refunded"
          ? "Returned. The amount is back on the available balance."
          : pending.release
            ? "Flag cleared. No money moved."
            : "Flag confirmed. No money moved.";
    setNotice(`${done} Audit entry ••${shortId(out.audit_id)}.`);
    await queryClient.invalidateQueries({ queryKey: ["risk"] });
  }

  return (
    <div className="space-y-10">
      <p>
        <Link href="/risk" className="text-caption font-semibold text-highland">
          Back to the queue
        </Link>
      </p>

      {!allowed ? (
        <p role="alert" className="border border-line bg-surface px-6 py-6 text-body text-ink">
          Your role cannot review held payments.
        </p>
      ) : flag.error ? (
        <p role="alert" className="border border-danger/30 bg-danger/5 px-6 py-6 text-body text-danger">
          {describeProblem(flag.error).message}
        </p>
      ) : flag.isPending || !flag.data ? (
        <div aria-busy="true" className="h-40 animate-pulse bg-ink/[0.05]">
          <span className="sr-only" role="status">
            Loading this payment…
          </span>
        </div>
      ) : (
        <FlagBody
          item={flag.data}
          notice={notice}
          onRelease={() => {
            setNotice(null);
            setPending(decisionFor(flag.data, true));
          }}
          onReject={() => {
            setNotice(null);
            setPending(decisionFor(flag.data, false));
          }}
        />
      )}

      <ConfirmDialog
        decision={pending?.decision ?? null}
        onConfirm={confirm}
        onClose={() => setPending(null)}
      />
    </div>
  );
}

function decisionFor(item: RiskFlagDetail, release: boolean): Pending {
  const amount = formatETB(item.amount_minor);
  const name = item.customer.display_name;
  const recipient = item.recipient_name ?? "the recipient";
  if (item.held) {
    return release
      ? { release, decision: { kind: "release-hold", name, amount, recipient } }
      : { release, decision: { kind: "return-hold", name, amount } };
  }
  return release
    ? { release, decision: { kind: "clear-flag", name } }
    : { release, decision: { kind: "confirm-flag", name } };
}

function FlagBody({
  item,
  notice,
  onRelease,
  onReject,
}: {
  item: RiskFlagDetail;
  notice: string | null;
  onRelease: () => void;
  onReject: () => void;
}) {
  const open = item.status === "open";
  const reserved = item.held ? item.hold_amount_minor || item.amount_minor : item.amount_minor;

  return (
    <>
      <header className={cn("px-6 py-6", item.held ? "border-l-4 border-copper bg-surface" : "border-l-4 border-line")}>
        <p className="font-display text-[2.5rem] leading-none text-ink">{formatETB(reserved)}</p>
        <p className="mt-4 max-w-xl text-body text-ink">
          {item.held
            ? `This birr is already set aside for ${item.customer.display_name}. Release finishes the payment${item.recipient_name ? ` to ${item.recipient_name}` : ""}. Return puts the amount back on the available balance.`
            : `This payment already settled. Clearing or confirming the flag does not move ${item.customer.display_name}'s money.`}
        </p>
        <p className="mt-2 max-w-xl text-caption text-ink-muted">
          {item.customer.display_name} is told this payment needs a quick review.
        </p>
      </header>

      <dl className="grid gap-4 sm:grid-cols-3">
        <Fact label="Customer" value={item.customer.display_name} detail={item.customer.phone} />
        <Fact label="Reference" value={item.reference ?? "No reference yet"} detail={item.transaction_status ?? ""} />
        <Fact
          label="Waiting since"
          value={formatAgo(item.created_at)}
          detail={item.resolved_at ? `Decided ${formatDateTime(item.resolved_at)}` : formatDateTime(item.created_at)}
        />
      </dl>

      {notice ? (
        <p role="status" className="flex items-center gap-2.5 border border-success/30 bg-success/5 px-4 py-3 text-caption text-ink">
          <CircleCheck aria-hidden className="h-4 w-4 text-success" />
          {notice}
        </p>
      ) : null}

      <section className="space-y-3">
        <h2 className="font-display text-title text-ink">Rules that fired</h2>
        {item.rules.length === 0 ? (
          <p className="text-body text-ink-muted">No rule detail was stored with this decision.</p>
        ) : (
          <ul className="border-y border-line">
            {item.rules.map((rule) => (
              <li key={`${rule.code}-${rule.version}`} className="border-b border-line py-3 last:border-b-0">
                <p className="text-body font-semibold text-ink">{ruleLabel(rule.code)}</p>
                <p className="font-mono text-caption text-ink-muted">
                  {rule.code} v{rule.version} {rule.outcome}
                </p>
                <p className="mt-1 max-w-xl text-caption text-ink-muted">{rule.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-title text-ink">Recent activity</h2>
        {item.history.length === 0 ? (
          <p className="text-body text-ink-muted">No other payments on this account.</p>
        ) : (
          <ul className="border-y border-line">
            {item.history.map((row) => (
              <li
                key={row.id}
                className="grid gap-1 border-b border-line py-3 last:border-b-0 sm:grid-cols-[8rem_minmax(0,1fr)_auto] sm:items-baseline sm:gap-4"
              >
                <p className="font-mono text-caption text-ink">{formatETB(row.amount_minor)}</p>
                <p className="text-caption text-ink">
                  {row.direction === "out" ? "Sent" : "Received"} {row.reference}
                  <span className="text-ink-muted"> {row.status.replaceAll("_", " ")}</span>
                </p>
                <p className="font-mono text-caption text-ink-muted">{formatAgo(row.created_at)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {item.notes ? (
        <section className="space-y-2">
          <h2 className="font-display text-title text-ink">Note</h2>
          <p className="max-w-xl text-body text-ink">{item.notes}</p>
          {item.resolver_name ? <p className="text-caption text-ink-muted">{item.resolver_name}</p> : null}
        </section>
      ) : null}

      {open ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button type="button" onClick={onRelease}>
            {item.held ? "Release the payment" : "Clear the flag"}
          </Button>
          <Button type="button" variant="danger" onClick={onReject}>
            {item.held ? "Return the money" : "Confirm the flag"}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function Fact({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="text-body font-semibold text-ink">{value}</dd>
      {detail ? <dd className="font-mono text-caption text-ink-muted">{detail}</dd> : null}
    </div>
  );
}
