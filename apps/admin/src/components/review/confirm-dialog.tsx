"use client";

import { ScrollText, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Button, FormError, Textarea } from "@/components/ui";
import { describeProblem } from "@/lib/problem";
import { AUDIT_NOTE, consequences, MAX_REASON, reasonProblem, type Decision } from "@/lib/review";
import { cn } from "@/lib/utils";

type Props = {
  decision: Decision | null;
  /** Shown above the consequences, e.g. the send-only / full choice. */
  chooser?: React.ReactNode;
  reasonPlaceholder?: string;
  onConfirm: (reason: string) => Promise<void>;
  /** Called when the decision is stale (someone else got there first). */
  onStale?: () => void;
  onClose: () => void;
};

/**
 * The one place a console decision is made. It says exactly what will
 * happen, asks why, and only then lets the button do it.
 */
export function ConfirmDialog({ decision, chooser, reasonPlaceholder, onConfirm, onStale, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = decision !== null;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      setReason("");
      setTouched(false);
      setError(null);
      el.showModal();
      // showModal focuses the first control (the close button); the reason is what needs typing.
      reasonRef.current?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  if (!decision) return <dialog ref={ref} className="console-dialog" onClose={onClose} />;

  const c = consequences(decision);
  const problem = reasonProblem(reason);
  const showProblem = touched && problem;
  const length = [...reason.trim()].length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      ref.current?.close();
    } catch (err) {
      const { message, recovery } = describeProblem(err);
      setError(message);
      if (recovery === "restart") onStale?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      className="console-dialog w-[min(34rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-line bg-surface p-0 text-ink shadow-2xl"
    >
      <form onSubmit={(e) => void submit(e)} noValidate>
        <div className={cn("h-1.5", c.tone === "go" ? "bg-highland" : "bg-danger")} aria-hidden />
        <div className="space-y-5 px-6 pb-6 pt-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="font-mono text-[0.6875rem] uppercase tracking-[0.2em] text-ink-muted">Confirm</p>
              <h2 id={titleId} className="text-title text-ink">
                {c.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              disabled={busy}
              aria-label="Cancel"
              className="-mr-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-ink/5 hover:text-ink"
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          </div>

          {chooser}

          <div>
            <p className="text-caption font-semibold text-ink">What happens when you confirm</p>
            <ol className="mt-2 space-y-2">
              {c.effects.map((line, i) => (
                <li key={line} className="flex gap-3 text-body text-ink">
                  <span
                    aria-hidden
                    className={cn(
                      "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[0.6875rem] font-semibold",
                      c.tone === "go" ? "bg-highland/10 text-highland" : "bg-danger/10 text-danger",
                    )}
                  >
                    {i + 1}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor={reasonId} className="text-caption font-semibold text-ink">
                Reason
              </label>
              <span className={cn("font-mono text-[0.75rem]", length > MAX_REASON ? "text-danger" : "text-ink-muted")}>
                {length}/{MAX_REASON}
              </span>
            </div>
            <Textarea
              ref={reasonRef}
              id={reasonId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder={reasonPlaceholder ?? "What you checked, and why this is the right call."}
              aria-invalid={showProblem ? true : undefined}
              aria-describedby={showProblem ? `${reasonId}-problem` : undefined}
            />
            {showProblem ? (
              <p id={`${reasonId}-problem`} className="text-caption text-danger">
                {problem}
              </p>
            ) : null}
          </div>

          <p className="flex items-start gap-2.5 rounded-md border border-copper/40 bg-copper/5 px-3 py-2.5 text-caption text-ink">
            <ScrollText aria-hidden className="mt-px h-4 w-4 shrink-0 text-copper-ink" />
            {AUDIT_NOTE}
          </p>

          <FormError message={error} />

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => ref.current?.close()} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant={c.tone === "go" ? "primary" : "danger"} busy={busy}>
              {busy ? "Saving…" : c.confirmLabel}
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
