"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  CircleCheck,
  KeyRound,
  Phone,
  ShieldBan,
  Snowflake,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/customers/avatar";
import { ConfirmDialog } from "@/components/review/confirm-dialog";
import { useStaff } from "@/components/shell/use-staff";
import { Badge, Button, Panel } from "@/components/ui";
import {
  freezeWallet,
  getCustomer,
  listStaffActions,
  unfreezeWallet,
  type CustomerDetail,
  type CustomerWallet,
  type StaffAction,
} from "@/lib/api";
import { ACTIVITY_KIND, CUSTOMER_STATUS, customerStatusTone } from "@/lib/customers";
import { formatDate, formatDateTime, formatETB, formatPhone, shortId, tierLabel } from "@/lib/format";
import { ApiError, describeProblem } from "@/lib/problem";
import { ACTION_LABEL, FREEZE_LABEL, type Decision, type FreezeMode } from "@/lib/review";
import { ROLE_LABEL, type StaffRole } from "@/lib/roles";
import { cn } from "@/lib/utils";

export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const { data: me } = useStaff();
  const queryClient = useQueryClient();
  const canRead = me?.permissions.includes("users.read") ?? false;
  const canFreeze = me?.permissions.includes("users.freeze") ?? false;
  const canAudit = me?.permissions.includes("audit.read") ?? false;

  const customer = useQuery({ queryKey: ["customer", id], queryFn: () => getCustomer(id), enabled: canRead });
  const actions = useQuery({
    queryKey: ["customer", id, "staff-actions"],
    queryFn: () => listStaffActions(id),
    enabled: canAudit,
  });

  const [decision, setDecision] = useState<Decision | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["customer", id] });
    void queryClient.invalidateQueries({ queryKey: ["customers", "search"] });
  }

  if (!me) return null;
  if (!canRead) {
    return (
      <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
        Your role cannot look up customers.
      </p>
    );
  }
  if (customer.error) {
    const missing = customer.error instanceof ApiError && customer.error.status === 404;
    return (
      <div className="space-y-6">
        <BackLink />
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          {missing ? "No customer has this ID." : describeProblem(customer.error).message}
        </p>
      </div>
    );
  }
  if (!customer.data) return <DetailSkeleton />;

  const { customer: c, wallets, kyc, activity } = customer.data;
  const frozen = wallets.some((w) => w.status === "frozen");

  async function confirm(reason: string) {
    if (!decision) return;
    if (decision.kind === "freeze") {
      const out = await freezeWallet(decision.walletId, decision.mode, reason);
      setNotice(`${FREEZE_LABEL[decision.mode]} is on. Audit entry ••${shortId(out.audit_id)}.`);
    } else if (decision.kind === "unfreeze") {
      const out = await unfreezeWallet(decision.walletId, reason);
      setNotice(`Wallet unfrozen. Audit entry ••${shortId(out.audit_id)}.`);
    }
    refresh();
  }

  return (
    <div className="space-y-8">
      <BackLink />

      <header className="flex flex-col gap-5 rounded-lg border border-line bg-surface p-6 sm:flex-row sm:items-center">
        <Avatar name={c.display_name} size="lg" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <h1 className="font-display text-display text-ink">{c.display_name}</h1>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink-muted">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Phone aria-hidden className="h-4 w-4" />
              {formatPhone(c.phone)}
            </span>
            {c.handle ? <span>@{c.handle}</span> : null}
            <span>Joined {formatDate(c.created_at)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {frozen ? (
            <Badge tone="bad" icon={<Snowflake aria-hidden className="h-3.5 w-3.5" />}>
              Frozen
            </Badge>
          ) : null}
          <Badge tone={customerStatusTone(c.status)}>{CUSTOMER_STATUS[c.status]}</Badge>
          <Badge tone="brand" icon={<BadgeCheck aria-hidden className="h-3.5 w-3.5" />}>
            {tierLabel(c.kyc_tier)}
          </Badge>
        </div>
      </header>

      {notice ? (
        <p
          role="status"
          className="flex items-center gap-2.5 rounded-md border border-success/30 bg-success/5 px-4 py-3 text-caption text-ink"
        >
          <CircleCheck aria-hidden className="h-4 w-4 text-success" />
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-6">
          <section aria-label="Wallets" className="space-y-4">
            {wallets.map((w) => (
              <WalletCard
                key={w.id}
                wallet={w}
                canFreeze={canFreeze}
                onFreeze={() => {
                  setNotice(null);
                  setDecision({
                    kind: "freeze",
                    name: c.display_name,
                    walletId: w.id,
                    mode: w.freeze_mode === "debit" ? "full" : "debit",
                    currentMode: w.freeze_mode,
                  });
                }}
                onUnfreeze={() => {
                  setNotice(null);
                  setDecision({ kind: "unfreeze", name: c.display_name, walletId: w.id, currentMode: w.freeze_mode });
                }}
              />
            ))}
          </section>
          <ActivityPanel activity={activity} canOpen={me.permissions.includes("ledger.read")} />
        </div>

        <div className="space-y-6">
          <ProfilePanel customer={customer.data} />
          <KycPanel kyc={kyc} />
          {canAudit ? <StaffActionsPanel actions={actions.data} loading={actions.isPending} /> : null}
        </div>
      </div>

      <ConfirmDialog
        decision={decision}
        onConfirm={confirm}
        onStale={refresh}
        onClose={() => setDecision(null)}
        reasonPlaceholder={
          decision?.kind === "unfreeze" ? "Why it is safe to let money move again." : "The case, report, or order behind this."
        }
        chooser={
          decision?.kind === "freeze" ? (
            <FreezeChooser
              value={decision.mode}
              current={decision.currentMode}
              onChange={(mode) => setDecision({ ...decision, mode })}
            />
          ) : null
        }
      />
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/customers"
      className="inline-flex items-center gap-1.5 text-caption font-semibold text-ink-muted hover:text-ink"
    >
      <ArrowLeft aria-hidden className="h-4 w-4" />
      Customers
    </Link>
  );
}

function WalletCard({
  wallet: w,
  canFreeze,
  onFreeze,
  onUnfreeze,
}: {
  wallet: CustomerWallet;
  canFreeze: boolean;
  onFreeze: () => void;
  onUnfreeze: () => void;
}) {
  const frozen = w.status === "frozen";
  const closed = w.status === "closed";
  return (
    <article
      className={cn(
        "overflow-hidden rounded-lg border bg-surface",
        frozen ? "border-danger/40" : "border-line",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-4 px-5 py-3 text-caption",
          frozen ? "bg-danger/[0.06]" : "bg-highland/[0.04]",
        )}
      >
        <span className="font-mono uppercase tracking-wider text-ink-muted">
          {w.currency} wallet ••{shortId(w.id)}
        </span>
        {frozen ? (
          <Badge tone="bad" icon={<Snowflake aria-hidden className="h-3.5 w-3.5" />}>
            {FREEZE_LABEL[w.freeze_mode]}
          </Badge>
        ) : closed ? (
          <Badge>Closed</Badge>
        ) : (
          <Badge tone="good">Moving money</Badge>
        )}
      </div>
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-caption text-ink-muted">Available</p>
          <p className="font-display text-[2.25rem] leading-tight text-ink">{formatETB(w.available_minor)}</p>
          <p className="mt-1 text-caption text-ink-muted">
            Ledger {formatETB(w.ledger_balance_minor)}
            {w.held_minor > 0 ? ` · ${formatETB(w.held_minor)} held for cash-out` : ""}
          </p>
        </div>
        {canFreeze && !closed ? (
          <div className="flex flex-wrap gap-2">
            {frozen ? (
              <>
                <Button variant="outline" onClick={onFreeze}>
                  <ShieldBan aria-hidden className="h-4 w-4" />
                  Change freeze
                </Button>
                <Button onClick={onUnfreeze}>
                  <Sun aria-hidden className="h-4 w-4" />
                  Unfreeze
                </Button>
              </>
            ) : (
              <Button variant="danger" onClick={onFreeze}>
                <Snowflake aria-hidden className="h-4 w-4" />
                Freeze wallet
              </Button>
            )}
          </div>
        ) : null}
      </div>
      {frozen && w.frozen_reason ? (
        <p className="border-t border-danger/20 px-5 py-3 text-caption text-ink">
          <span className="font-semibold">Reason:</span> {w.frozen_reason}
        </p>
      ) : null}
    </article>
  );
}

function FreezeChooser({
  value,
  current,
  onChange,
}: {
  value: "debit" | "full";
  current: FreezeMode;
  onChange: (mode: "debit" | "full") => void;
}) {
  const options = [
    { mode: "debit" as const, title: "Send-only freeze", body: "Blocks sending and cash-out. Money can still come in." },
    { mode: "full" as const, title: "Full freeze", body: "Blocks everything, in and out." },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="text-caption font-semibold text-ink">How much to freeze</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => {
          const isCurrent = current === o.mode;
          const checked = value === o.mode;
          return (
            <label
              key={o.mode}
              className={cn(
                "relative flex cursor-pointer flex-col gap-1 rounded-md border p-3 transition-colors",
                checked ? "border-danger bg-danger/[0.04] ring-1 ring-danger" : "border-line hover:border-ink/30",
                isCurrent && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name="freeze-mode"
                value={o.mode}
                checked={checked}
                disabled={isCurrent}
                onChange={() => onChange(o.mode)}
                className="sr-only"
              />
              <span className="text-body font-semibold text-ink">{o.title}</span>
              <span className="text-caption text-ink-muted">{isCurrent ? "This is the current freeze." : o.body}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ActivityPanel({ activity, canOpen }: { activity: CustomerDetail["activity"]; canOpen: boolean }) {
  return (
    <Panel title="Recent activity" action={<span className="text-caption text-ink-muted">Last 20</span>}>
      {activity.length === 0 ? (
        <p className="px-5 py-8 text-center text-caption text-ink-muted">No transactions yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {activity.map((a) => {
            const out = a.direction === "out";
            const body = (
              <>
                <span
                  aria-hidden
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                    out ? "bg-ink/[0.06] text-ink" : "bg-success/10 text-success",
                  )}
                >
                  {out ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownLeft className="h-4 w-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-body font-semibold text-ink", canOpen && "group-hover:text-highland")}>
                    {ACTIVITY_KIND[a.kind]} <span className="sr-only">{out ? "sent" : "received"}</span>
                  </p>
                  <p className="truncate text-caption text-ink-muted">
                    <span className="font-mono">{a.reference}</span> · {formatDateTime(a.created_at)}
                  </p>
                </div>
                <div className="text-right">
                  <p className={cn("font-mono text-body font-semibold", out ? "text-ink" : "text-success")}>
                    {out ? "−" : "+"}
                    {formatETB(a.amount_minor).replace("ETB ", "")}
                  </p>
                  <p className="text-caption capitalize text-ink-muted">{a.status.replace(/_/g, " ")}</p>
                </div>
              </>
            );
            return (
              <li key={a.id}>
                {canOpen ? (
                  <Link
                    href={`/transactions/${a.id}`}
                    className="group flex items-center gap-4 px-5 py-3 transition-colors hover:bg-highland/[0.03]"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-center gap-4 px-5 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function ProfilePanel({ customer: { customer: c } }: { customer: CustomerDetail }) {
  const pinLocked = c.pin_locked_until && new Date(c.pin_locked_until) > new Date();
  const rows: { label: string; value: React.ReactNode }[] = [
    {
      label: "Phone",
      value: c.phone_verified_at ? (
        <span className="text-success">Verified {formatDate(c.phone_verified_at)}</span>
      ) : (
        <span className="text-warning">Not verified</span>
      ),
    },
    {
      label: "PIN",
      value: pinLocked ? (
        <span className="text-danger">Locked until {formatDateTime(c.pin_locked_until!)}</span>
      ) : c.pin_set ? (
        "Set"
      ) : (
        <span className="text-warning">Not set</span>
      ),
    },
    { label: "Customer ID", value: <span className="break-all font-mono text-[0.75rem]">{c.id}</span> },
  ];
  return (
    <Panel title="Profile">
      <dl className="divide-y divide-line">
        {rows.map((r) => (
          <div key={r.label} className="flex items-start justify-between gap-4 px-5 py-3 text-caption">
            <dt className="flex items-center gap-2 text-ink-muted">
              {r.label === "PIN" ? <KeyRound aria-hidden className="h-3.5 w-3.5" /> : null}
              {r.label}
            </dt>
            <dd className="text-right font-semibold text-ink">{r.value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function KycPanel({ kyc }: { kyc: CustomerDetail["kyc"] }) {
  return (
    <Panel title="KYC applications">
      {kyc.length === 0 ? (
        <p className="px-5 py-6 text-caption text-ink-muted">No applications yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {kyc.map((k) => (
            <li key={k.id} className="space-y-1 px-5 py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-body font-semibold text-ink">{tierLabel(k.target_tier)}</span>
                <Badge tone={k.status === "approved" ? "good" : k.status === "rejected" ? "bad" : "warn"}>
                  {k.status === "submitted" ? "Waiting" : k.status === "approved" ? "Approved" : "Rejected"}
                </Badge>
              </div>
              <p className="text-caption text-ink-muted">
                Sent {formatDate(k.created_at)}
                {k.reviewed_at ? ` · decided ${formatDate(k.reviewed_at)}` : ""}
                {k.reviewer_name ? ` by ${k.reviewer_name}` : ""}
              </p>
              {k.reason ? <p className="text-caption text-ink">“{k.reason}”</p> : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function StaffActionsPanel({ actions, loading }: { actions: StaffAction[] | undefined; loading: boolean }) {
  return (
    <Panel title="Staff actions" action={<span className="text-caption text-ink-muted">From the audit log</span>}>
      {loading ? (
        <p className="px-5 py-6 text-caption text-ink-muted">Loading…</p>
      ) : !actions || actions.length === 0 ? (
        <p className="px-5 py-6 text-caption text-ink-muted">No staff has acted on this customer.</p>
      ) : (
        <ol className="relative space-y-5 px-5 py-5">
          <span aria-hidden className="absolute bottom-5 left-[1.6rem] top-5 w-px bg-line" />
          {actions.map((a) => (
            <StaffActionItem key={a.id} action={a} />
          ))}
        </ol>
      )}
    </Panel>
  );
}

function StaffActionItem({ action: a }: { action: StaffAction }) {
  const s = a.summary as { reason?: string; before?: Record<string, unknown>; after?: Record<string, unknown> };
  const change = describeChange(a.action, s.before, s.after);
  const stop = a.action === "wallet.frozen" || a.action === "kyc.rejected";
  return (
    <li className="relative flex gap-4">
      <span
        aria-hidden
        className={cn(
          "relative z-10 mt-1 h-3 w-3 shrink-0 rounded-full ring-4 ring-surface",
          stop ? "bg-danger" : "bg-highland",
        )}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-caption">
          <span className="font-semibold text-ink">{ACTION_LABEL[a.action] ?? a.action}</span>
          <span className="text-ink-muted"> · {formatDateTime(a.created_at)}</span>
        </p>
        {change ? <p className="font-mono text-[0.75rem] text-ink">{change}</p> : null}
        {s.reason ? <p className="text-caption text-ink">“{s.reason}”</p> : null}
        <p className="text-[0.75rem] text-ink-muted">
          {a.actor ? `${a.actor.display_name} · ${ROLE_LABEL[a.actor.role as StaffRole]}` : "Unknown staff"}
        </p>
      </div>
    </li>
  );
}

function describeChange(action: string, before?: Record<string, unknown>, after?: Record<string, unknown>): string | null {
  if (!before || !after) return null;
  if (action.startsWith("kyc.")) return `Tier ${String(before.kyc_tier)} → Tier ${String(after.kyc_tier)}`;
  if (action.startsWith("wallet.")) {
    const label = (m: unknown) => FREEZE_LABEL[(m as FreezeMode) ?? "none"] ?? String(m);
    return `${label(before.freeze_mode)} → ${label(after.freeze_mode)}`;
  }
  return null;
}

function DetailSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span className="sr-only" role="status">
        Loading customer…
      </span>
      <div className="h-28 animate-pulse rounded-lg bg-ink/[0.05]" />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="h-48 animate-pulse rounded-lg bg-ink/[0.05]" />
        <div className="h-48 animate-pulse rounded-lg bg-ink/[0.05]" />
      </div>
    </div>
  );
}
