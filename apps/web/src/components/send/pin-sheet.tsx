"use client";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Keypad } from "@/components/send/keypad";
import type { ProblemView } from "@/lib/send/problems";
import { cn } from "@/lib/utils";

type PinSheetProps = {
  sending: boolean;
  pinLength: number;
  problem: ProblemView | null;
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  onClose: () => void;
  onDismissProblem: () => void;
  closeLabel?: string;
};

const TABBABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function tabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    return true;
  });
}

export function PinSheet({
  sending,
  pinLength,
  problem,
  onDigit,
  onBackspace,
  onClose,
  onDismissProblem,
  closeLabel = "Back to review",
}: PinSheetProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);
  const sendingRef = useRef(sending);
  onCloseRef.current = onClose;
  sendingRef.current = sending;

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    const root = dialogRef.current;
    if (!root) return;
    const previously = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (sendingRef.current) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !root) return;

      const items = tabbables(root);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;

      const current = document.activeElement;
      const inside = current instanceof Node && root.contains(current);
      if (event.shiftKey) {
        if (!inside || current === first) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (!inside || current === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previously?.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <div
        className="absolute inset-0 bg-ink/40"
        aria-hidden
        onClick={() => {
          if (!sending) onClose();
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pin-title"
        aria-describedby="pin-help"
        className="relative z-10 w-full max-w-shell rounded-t-2xl border border-line bg-paper px-4 pb-8 pt-5 shadow-lg"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line" aria-hidden />
        <button
          type="button"
          onClick={onClose}
          disabled={sending}
          className="text-caption font-semibold text-highland disabled:opacity-40"
        >
          {closeLabel}
        </button>
        <h2
          id="pin-title"
          ref={titleRef}
          tabIndex={-1}
          className="mt-3 font-display text-title text-ink outline-none"
        >
          Enter your PIN
        </h2>
        <p id="pin-help" className="mt-1 text-body text-ink-muted">
          Four digits. We wait for Twofold to record the move — nothing is final until then.
        </p>

        <p className="sr-only" aria-live="polite">
          {pinLength} of 4 digits entered
        </p>
        <div className="mt-5 flex justify-center gap-3" aria-hidden>
          {Array.from({ length: 4 }, (_, index) => (
            <span
              key={index}
              className={cn(
                "h-3 w-3 rounded-full border border-highland",
                index < pinLength ? "bg-highland" : "bg-transparent",
              )}
            />
          ))}
        </div>

        {problem ? (
          <div className="mt-5 space-y-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-4" role="alert">
            <p className="font-display text-headline text-danger">{problem.title}</p>
            <p className="text-body text-ink-muted">{problem.body}</p>
            <Button type="button" className="w-full" onClick={onDismissProblem}>
              {problem.actionLabel}
            </Button>
          </div>
        ) : null}

        {sending ? (
          <p className="mt-6 text-center text-body text-ink" role="status" aria-live="assertive">
            Recording with Twofold. Nothing is final until the server confirms.
          </p>
        ) : (
          <div className="mt-5">
            <Keypad
              label="PIN keypad"
              disabled={Boolean(problem)}
              onDigit={onDigit}
              onBackspace={onBackspace}
            />
          </div>
        )}
      </div>
    </div>
  );
}
