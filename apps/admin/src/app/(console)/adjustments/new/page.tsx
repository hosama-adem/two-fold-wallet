"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleCheck, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";

import { useStaff } from "@/components/shell/use-staff";
import { Button, Field, FormError, PageHeader, Textarea } from "@/components/ui";
import { createAdjustment, searchAccounts, type LedgerAccount } from "@/lib/api";
import { columnBalance, evidenceProblem, narrativeProblem, parseBirr } from "@/lib/adjustments";
import { formatETB, shortId } from "@/lib/format";
import { accountLabel } from "@/lib/ledger";
import { describeProblem } from "@/lib/problem";
import { cn } from "@/lib/utils";

type Direction = "debit" | "credit";

type Row = {
  key: string;
  account: LedgerAccount | null;
  direction: Direction;
  amount: string;
};

function blank(direction: Direction): Row {
  return { key: crypto.randomUUID(), account: null, direction, amount: "" };
}

export default function NewAdjustmentPage() {
  const { data: me } = useStaff();
  const allowed = me?.permissions.includes("adjustments.draft") ?? false;
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [rows, setRows] = useState<Row[]>([
    { key: "line-1", account: null, direction: "debit", amount: "" },
    { key: "line-2", account: null, direction: "credit", amount: "" },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; auditId: string } | null>(null);

  if (!me) return null;
  if (!allowed) {
    return (
      <div className="space-y-8">
        <PageHeader eyebrow="Adjustments" title="Draft a correction" />
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot draft adjustments.
        </p>
      </div>
    );
  }
  if (saved) {
    return (
      <div className="space-y-8">
        <PageHeader eyebrow="Adjustments" title="The draft is waiting">
          You wrote it, so you cannot approve it. Another finance officer posts the journal. Until then, nothing on
          the books has moved.
        </PageHeader>
        <p role="status" className="flex items-center gap-2.5 rounded-md border border-success/30 bg-success/5 px-4 py-3 text-caption text-ink">
          <CircleCheck aria-hidden className="h-4 w-4 text-success" />
          Saved ••{shortId(saved.id)}. Audit entry ••{shortId(saved.auditId)}.
        </p>
        <Link href="/adjustments" className="inline-flex h-11 items-center rounded-md bg-highland px-5 text-body font-semibold text-white hover:bg-highland-deep">
          Open the queue
        </Link>
      </div>
    );
  }

  const parsed = rows.map((row) => ({ ...row, minor: parseBirr(row.amount) }));
  const counted = parsed.filter((row) => row.minor !== null).map((row) => ({ direction: row.direction, amount_minor: row.minor as number }));
  const sums = columnBalance(counted);
  const complete = parsed.every((row) => row.account && row.minor !== null);
  const words = narrativeProblem(reason);
  const link = evidenceProblem(evidence);
  const ready = complete && sums.balanced && !words && !link;

  function update(key: string, next: Partial<Row>) {
    setRows((rows) => rows.map((row) => (row.key === key ? { ...row, ...next } : row)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const out = await createAdjustment({
        reason: reason.trim(),
        ...(evidence.trim() ? { evidence_url: evidence.trim() } : {}),
        currency: "ETB",
        lines: parsed.map((row) => ({
          account_id: row.account!.id,
          direction: row.direction,
          amount_minor: row.minor as number,
        })),
      });
      setSaved({ id: out.adjustment.id, auditId: out.audit_id });
    } catch (err) {
      setError(describeProblem(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-8">
      <PageHeader eyebrow="Adjustments" title="Draft a correction">
        Put the debits and the credits on the page and make them equal. Saving writes a draft and an audit row. It
        does not post a journal, and you will not be able to approve it yourself.
      </PageHeader>

      <div className="space-y-5 rounded-lg border border-line bg-surface p-5">
        <Field id="reason" label="Why this correction" hint="What you looked at, in a sentence another person can check.">
          <Textarea
            id="reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            minLength={3}
            maxLength={500}
            placeholder="Telebirr settlement for 3 Dec was 250.00 ETB short. The file is linked below."
            aria-invalid={words ? true : undefined}
          />
        </Field>
        <Field id="evidence" label="Evidence link" hint="Optional. An https link to the file or ticket.">
          <input
            id="evidence"
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            inputMode="url"
            placeholder="https://"
            aria-invalid={link ? true : undefined}
            className="h-11 w-full rounded-md border border-line bg-surface px-3 text-body text-ink placeholder:text-ink-muted"
          />
        </Field>
        {words || link ? <FormError message={words ?? link} /> : null}
      </div>

      <fieldset className="space-y-3">
        <legend className="text-headline text-ink">Lines</legend>
        <p className="text-caption text-ink-muted">Each line is a debit or a credit. Amounts are in birr, stored as santim.</p>
        <ul className="space-y-3">
          {rows.map((row, index) => (
            <li key={row.key} className="rounded-lg border border-line bg-surface p-4">
              <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_8rem_9rem_auto] md:items-end">
                <AccountField
                  id={`account-${index}`}
                  account={row.account}
                  onChange={(account) => update(row.key, { account })}
                />
                <Field id={`side-${index}`} label="Side">
                  <select
                    id={`side-${index}`}
                    value={row.direction}
                    onChange={(e) => update(row.key, { direction: e.target.value as Direction })}
                    className="h-11 w-full rounded-md border border-line bg-surface px-3 text-caption font-semibold text-ink"
                  >
                    <option value="debit">Debit</option>
                    <option value="credit">Credit</option>
                  </select>
                </Field>
                <Field id={`amount-${index}`} label="Amount (ETB)">
                  <input
                    id={`amount-${index}`}
                    value={row.amount}
                    onChange={(e) => update(row.key, { amount: e.target.value })}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="h-11 w-full rounded-md border border-line bg-surface px-3 text-right font-mono text-body text-ink"
                  />
                </Field>
                <button
                  type="button"
                  disabled={rows.length <= 2}
                  onClick={() => setRows((rows) => rows.filter((item) => item.key !== row.key))}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-md px-3 text-caption font-semibold text-ink-muted hover:bg-ink/5 hover:text-danger disabled:opacity-40"
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                  <span className="sr-only">Remove line {index + 1}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
        <button
          type="button"
          disabled={rows.length >= 12}
          onClick={() => setRows((rows) => [...rows, blank(rows.length % 2 === 0 ? "debit" : "credit")])}
          className="inline-flex h-10 items-center gap-2 rounded-md px-3 text-caption font-semibold text-highland hover:bg-highland/5 disabled:opacity-40"
        >
          <Plus aria-hidden className="h-4 w-4" />
          Add a line
        </button>
      </fieldset>

      <div
        className={cn(
          "sticky bottom-4 rounded-lg border bg-surface p-5 shadow-sm",
          ready ? "border-success/40" : "border-line",
        )}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Total label="Debits" value={formatETB(sums.debit)} />
          <Total label="Credits" value={formatETB(sums.credit)} />
          <Total label="Debits − credits" value={formatETB(sums.difference)} emphasis={sums.difference === 0 && complete} />
        </div>
        <p className="mt-3 text-caption text-ink-muted">
          {ready
            ? "The columns match. Saving still does not move money."
            : complete
              ? "The columns have to match before this can be saved."
              : "Finish every line: an account, a side, and an amount like 250.00."}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!ready} busy={busy}>
            Save draft
          </Button>
          <Link href="/adjustments" className="text-caption font-semibold text-ink-muted underline-offset-4 hover:text-ink hover:underline">
            Cancel
          </Link>
        </div>
        <FormError message={error} />
      </div>
    </form>
  );
}

function Total({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div>
      <p className="text-[0.7rem] uppercase tracking-[0.14em] text-ink-muted">{label}</p>
      <p className={cn("font-mono text-title", emphasis ? "text-success" : "text-ink")}>{value}</p>
    </div>
  );
}

function AccountField({
  id,
  account,
  onChange,
}: {
  id: string;
  account: LedgerAccount | null;
  onChange: (account: LedgerAccount | null) => void;
}) {
  const listId = useId();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);

  const results = useQuery({
    queryKey: ["accounts", term],
    queryFn: () => searchAccounts(term),
    enabled: open && !account,
  });

  if (account) {
    return (
      <div className="space-y-1.5">
        <p className="text-caption font-semibold text-ink">Account</p>
        <div className="flex h-11 items-center justify-between gap-2 rounded-md border border-line px-3">
          <span className="truncate text-caption text-ink">
            <span className="font-semibold">{accountLabel(account)}</span>
            <span className="ml-2 font-mono text-ink-muted">{account.code}</span>
          </span>
          <button type="button" onClick={() => onChange(null)} className="text-caption font-semibold text-highland">
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
      <Field id={id} label="Account" {...(open && !text ? { hint: "Platform accounts. Type to find a wallet." } : {})}>
      <input
        id={id}
        value={text}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        placeholder="Suspense, fee revenue, or a customer's name"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 150);
        }}
        className="h-11 w-full rounded-md border border-line bg-surface px-3 text-body text-ink placeholder:text-ink-muted"
      />
      {open && results.data && results.data.length > 0 ? (
        <ul id={listId} role="listbox" className="mt-1 max-h-56 overflow-auto rounded-md border border-line bg-surface shadow-sm">
          {results.data.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                role="option"
                className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left hover:bg-ink/[0.04]"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(item);
                  setText("");
                  setOpen(false);
                }}
              >
                <span className="text-caption font-semibold text-ink">{accountLabel(item)}</span>
                <span className="font-mono text-[0.7rem] text-ink-muted">{item.code}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Field>
  );
}
