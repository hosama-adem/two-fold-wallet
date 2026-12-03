import { CircleAlert, CircleCheck, Undo2 } from "lucide-react";

import { Badge } from "@/components/ui";
import type { Journal } from "@/lib/api";
import { formatDateTime, formatETB, shortId } from "@/lib/format";
import { accountLabel, addsUp, column, KIND_LABEL, sumColumns, type TransactionKind } from "@/lib/ledger";
import { cn } from "@/lib/utils";

/**
 * One journal as an accountant reads it: every line in the debit or the
 * credit column, the two column totals, and the difference, which must be
 * zero. The sums are worked out here from the lines on screen.
 */
export function JournalCard({ journal: j, index }: { journal: Journal; index: number }) {
  const sums = sumColumns(j.lines);
  const ok = addsUp(j.lines);
  const disagrees = ok !== j.balanced;
  const reversal = j.kind === "reversal";

  return (
    <article
      aria-label={`Journal ${index + 1}`}
      className={cn("overflow-hidden rounded-lg border bg-surface", ok ? "border-line" : "border-danger/50")}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-ink/[0.02] px-5 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-caption uppercase tracking-wider text-ink-muted">
            Journal {index + 1} · ••{shortId(j.id)}
          </span>
          <Badge tone={reversal ? "copper" : "neutral"} icon={reversal ? <Undo2 aria-hidden className="h-3.5 w-3.5" /> : null}>
            {reversal ? "Reversal" : KIND_LABEL[j.kind as TransactionKind]}
          </Badge>
          {j.reversed_by_journal_id ? (
            <Badge tone="copper">Reversed by ••{shortId(j.reversed_by_journal_id)}</Badge>
          ) : null}
        </div>
        <time dateTime={j.created_at} className="text-caption text-ink-muted">
          {formatDateTime(j.created_at)}
        </time>
      </header>

      {j.description ? <p className="border-b border-line px-5 py-2.5 text-caption text-ink">{j.description}</p> : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-left text-caption">
          <caption className="sr-only">
            Journal lines with debit and credit columns. Debits minus credits should be zero.
          </caption>
          <thead>
            <tr className="border-b border-line text-[0.7rem] uppercase tracking-[0.14em] text-ink-muted">
              <th scope="col" className="px-5 py-2.5 font-semibold">
                Account
              </th>
              <th scope="col" className="w-36 px-4 py-2.5 text-right font-semibold">
                Debit
              </th>
              <th scope="col" className="w-36 border-l border-line px-4 py-2.5 text-right font-semibold">
                Credit
              </th>
              <th scope="col" className="hidden w-36 px-5 py-2.5 text-right font-semibold md:table-cell">
                Wallet after
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {j.lines.map((l) => (
              <tr key={l.id}>
                <th scope="row" className={cn("px-5 py-3 font-normal", l.credit_minor !== null && "pl-10")}>
                  <span className="block font-semibold text-ink">{accountLabel(l.account)}</span>
                  <span className="font-mono text-[0.7rem] text-ink-muted">
                    {l.account.type} · {l.account.owner_user_id ? `••${shortId(l.account.id)}` : l.account.code}
                  </span>
                </th>
                <td className="px-4 py-3 text-right font-mono text-body text-ink">{column(l.debit_minor)}</td>
                <td className="border-l border-line px-4 py-3 text-right font-mono text-body text-ink">
                  {column(l.credit_minor)}
                </td>
                <td className="hidden px-5 py-3 text-right font-mono text-ink-muted md:table-cell">
                  {l.balance_after_minor === null ? "—" : formatETB(l.balance_after_minor)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {sums.map((s) => (
              <tr key={s.currency} className="border-t-2 border-ink/80 font-semibold">
                <th scope="row" className="px-5 py-3 text-ink">
                  Total {sums.length > 1 ? s.currency : ""}
                </th>
                <td className="px-4 py-3 text-right font-mono text-body text-ink">{column(s.debit)}</td>
                <td className="border-l border-line px-4 py-3 text-right font-mono text-body text-ink">
                  {column(s.credit)}
                </td>
                <td className="hidden md:table-cell" />
              </tr>
            ))}
          </tfoot>
        </table>
      </div>

      <footer
        role="status"
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-caption",
          ok ? "bg-success/[0.07] text-ink" : "bg-danger/[0.07] text-danger",
        )}
      >
        <span className="flex items-center gap-2 font-semibold">
          {ok ? (
            <CircleCheck aria-hidden className="h-4 w-4 text-success" />
          ) : (
            <CircleAlert aria-hidden className="h-4 w-4" />
          )}
          {ok ? "Balanced" : "Does not balance"}
        </span>
        <span className="font-mono">
          {sums.map((s) => `debits − credits = ${formatETB(s.net)}`).join(" · ")}
        </span>
        {disagrees ? (
          <span className="w-full font-semibold text-danger">
            The server and this page disagree about this journal. Report it to engineering.
          </span>
        ) : null}
      </footer>
    </article>
  );
}
