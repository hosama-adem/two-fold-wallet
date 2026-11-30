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
};

export function PinSheet({
  sending,
  pinLength,
  problem,
  onDigit,
  onBackspace,
  onClose,
  onDismissProblem,
}: PinSheetProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !sending) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, sending]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <button
        type="button"
        className="absolute inset-0 bg-ink/40"
        aria-label="Back to review"
        onClick={onClose}
        disabled={sending}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pin-title"
        className="relative z-10 w-full max-w-shell rounded-t-2xl border border-line bg-paper px-4 pb-8 pt-5 shadow-lg"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line" aria-hidden />
        <h2 id="pin-title" ref={titleRef} tabIndex={-1} className="font-display text-title text-ink outline-none">
          Enter your PIN
        </h2>
        <p className="mt-1 text-body text-ink-muted">
          Four digits. We wait for Twofold to record the transfer — it is not sent until then.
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
            Recording the transfer. Nothing is sent until the server confirms.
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
