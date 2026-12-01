"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { RequestAmountStep } from "@/components/request/amount-step";
import { ConfirmStep } from "@/components/request/confirm-step";
import { RequestDoneStep } from "@/components/request/done-step";
import { NoteStep } from "@/components/request/note-step";
import { PayerStep } from "@/components/request/payer-step";
import { RequestStepRail } from "@/components/request/step-rail";
import { ProblemScreen } from "@/components/send/problem-screen";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requestKeys } from "@/hooks/use-requests";
import { useRecipientLookup } from "@/hooks/use-send-quote";
import { ApiError, type Problem } from "@/lib/api/problem";
import { minorFromDigits } from "@/lib/send/amount";
import { createMoneyRequest } from "@/lib/request/api";
import { describeRequestProblem } from "@/lib/request/problems";
import {
  buildAskHref,
  parseAskSearch,
  previousAskStep,
  resolveAskStep,
  type AskDraft,
  type AskStep,
} from "@/lib/request/query";
import { sanitizeNote } from "@/lib/send/query";
import { createSingleFlight } from "@/lib/send/single-flight";
import type { ProblemView } from "@/lib/send/problems";
import { useSessionGate, SignInGate } from "@/components/money-status/auth-gate";

function toProblem(err: unknown): Problem {
  if (err instanceof ApiError) return err.problem;
  return {
    status: 0,
    title: "Network",
    code: "network",
    detail: "Twofold did not answer.",
  };
}

export function RequestFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const search = params.toString();
  const draft = useMemo(() => parseAskSearch(search), [search]);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const { ready, isAuthenticated } = useSessionGate();
  const [query, setQuery] = useState(draft.q);
  const [digits, setDigits] = useState(draft.amount);
  const [note, setNote] = useState(draft.note);
  const [sending, setSending] = useState(false);
  const [blocker, setBlocker] = useState<Problem | null>(null);

  const writtenAmount = useRef(draft.amount);
  const writtenNote = useRef(draft.note);
  const flight = useRef(createSingleFlight());
  const qc = useQueryClient();

  const amountMinor = minorFromDigits(digits);
  const step = draft.step;
  const lookup = useRecipientLookup(draft.q);

  useEffect(() => {
    const resolved = resolveAskStep(draft);
    if (resolved !== draft.step) {
      router.replace(buildAskHref({ step: resolved }, draft));
    }
  }, [draft, router]);

  useEffect(() => {
    setQuery(draft.q);
  }, [draft.q]);

  useEffect(() => {
    if (draft.note !== writtenNote.current) {
      writtenNote.current = draft.note;
      setNote(draft.note);
    }
  }, [draft.note]);

  useEffect(() => {
    if (draft.amount !== writtenAmount.current) {
      writtenAmount.current = draft.amount;
      setDigits(draft.amount);
    }
  }, [draft.amount]);

  useEffect(() => {
    setBlocker(null);
  }, [step]);

  const nextPath = search ? `/request?${search}` : "/request";
  const inputMatches = query.trim() === draft.q;
  const recipient = inputMatches ? (lookup.data ?? null) : null;
  const lookupProblem =
    inputMatches && lookup.isError ? describeRequestProblem(toProblem(lookup.error), "ask") : null;
  const blockerView = blocker ? describeRequestProblem(blocker, "ask") : null;
  const shownProblem =
    blockerView ??
    (!blocker && step !== "payer" && step !== "done" && lookup.isError
      ? describeRequestProblem(toProblem(lookup.error), "ask")
      : null);
  const focusId = shownProblem ? "send-problem-title" : "request-title";

  useEffect(() => {
    document.getElementById(focusId)?.focus();
  }, [focusId, step]);

  function remember(patch: Partial<AskDraft>) {
    draftRef.current = { ...draftRef.current, ...patch };
  }

  function go(next: AskStep, extra?: Partial<AskDraft>, mode: "push" | "replace" = "push") {
    const href = buildAskHref({ step: next, ...extra }, draftRef.current);
    if (mode === "replace") router.replace(href);
    else router.push(href);
  }

  function onBack() {
    const prev = previousAskStep(step);
    if (!prev) {
      router.push("/");
      return;
    }
    const extra: Partial<AskDraft> =
      step === "amount"
        ? { amount: writtenAmount.current }
        : step === "note" || step === "confirm"
          ? { note: writtenNote.current, amount: writtenAmount.current }
          : {};
    go(prev, extra, "replace");
  }

  function applyDigits(next: string) {
    writtenAmount.current = next;
    setDigits(next);
    remember({ amount: next, step: "amount" });
    router.replace(buildAskHref({ step: "amount", amount: next }, draftRef.current));
  }

  function applyNote(next: string) {
    const clean = sanitizeNote(next);
    writtenNote.current = clean;
    setNote(clean);
    remember({ note: clean, step: "note" });
    router.replace(buildAskHref({ step: "note", note: clean, amount: writtenAmount.current }, draftRef.current));
  }

  function submit() {
    if (!recipient || amountMinor <= 0 || sending) return;
    const payer = draft.q;
    const trimmed = note.trim();
    void flight.current.run(async () => {
      setSending(true);
      try {
        const created = await createMoneyRequest({
          payer,
          amountMinor,
          ...(trimmed ? { note: trimmed } : {}),
        });
        await qc.invalidateQueries({ queryKey: requestKeys.all });
        setBlocker(null);
        router.replace(
          buildAskHref(
            { step: "done", id: created.id, note: trimmed, amount: writtenAmount.current },
            draftRef.current,
          ),
        );
      } catch (err) {
        setBlocker(toProblem(err));
      } finally {
        setSending(false);
      }
    });
  }

  function onProblemAction(view: ProblemView) {
    setBlocker(null);
    switch (view.action) {
      case "retry":
        submit();
        return;
      case "amount":
        go("amount", { amount: digits }, "replace");
        return;
      case "recipient":
        go("payer", undefined, "replace");
        return;
      case "review":
        go("confirm", { note, amount: digits }, "replace");
        return;
      case "set-pin":
        router.push("/pin");
        return;
      case "home":
        router.push("/requests");
        return;
      case "login":
        router.push(`/login?next=${encodeURIComponent(nextPath)}`);
        return;
      default:
        go("confirm", { note, amount: digits }, "replace");
    }
  }

  if (!ready) return <RequestFlowSkeleton />;

  if (!isAuthenticated) {
    return <SignInGate title="Request" next={nextPath} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption font-semibold uppercase tracking-[0.14em] text-ink-muted">Ask</p>
        <Link href="/requests" className="text-caption font-semibold text-highland">
          Requests
        </Link>
      </div>

      {step !== "done" && !shownProblem ? <RequestStepRail step={step} /> : null}
      {step !== "payer" && step !== "done" && !shownProblem ? (
        <button type="button" onClick={onBack} className="text-caption font-semibold text-highland">
          Back
        </button>
      ) : null}

      {shownProblem ? (
        <ProblemScreen view={shownProblem} onAction={() => onProblemAction(shownProblem)} onStartOver={() => router.push("/request")} />
      ) : null}

      {!shownProblem && step === "payer" ? (
        <PayerStep
          query={query}
          onQueryChange={setQuery}
          onSearch={(value) => {
            const next = value.trim();
            if (next.length < 3) return;
            if (next === draft.q) {
              void lookup.refetch();
              return;
            }
            remember({ q: next, step: "payer" });
            router.replace(buildAskHref({ step: "payer", q: next }, draftRef.current));
          }}
          recipient={recipient}
          searching={lookup.isFetching && inputMatches}
          confirmed={Boolean(recipient)}
          problem={lookupProblem}
          onContinue={() => go("amount", { amount: digits })}
        />
      ) : null}

      {!shownProblem && step === "amount" && recipient ? (
        <RequestAmountStep
          recipient={recipient}
          digits={digits}
          onDigits={applyDigits}
          currency="ETB"
          onContinue={() => go("note", { amount: writtenAmount.current })}
        />
      ) : null}

      {!shownProblem && step === "amount" && !recipient ? (
        <LookupWait loading={lookup.isLoading || lookup.isFetching} onBack={() => go("payer", undefined, "replace")} />
      ) : null}

      {!shownProblem && step === "note" && recipient ? (
        <NoteStep
          recipient={recipient}
          amountMinor={amountMinor}
          currency="ETB"
          note={note}
          onNote={applyNote}
          onContinue={() => go("confirm", { note: writtenNote.current.trim(), amount: writtenAmount.current })}
        />
      ) : null}

      {!shownProblem && step === "note" && !recipient ? (
        <LookupWait loading={lookup.isLoading || lookup.isFetching} onBack={() => go("payer", undefined, "replace")} />
      ) : null}

      {!shownProblem && step === "confirm" && recipient ? (
        <ConfirmStep
          recipient={recipient}
          amountMinor={amountMinor}
          currency="ETB"
          note={note.trim()}
          sending={sending}
          onSubmit={submit}
        />
      ) : null}

      {!shownProblem && step === "confirm" && !recipient ? (
        <LookupWait loading={lookup.isLoading || lookup.isFetching} onBack={() => go("payer", undefined, "replace")} />
      ) : null}

      {step === "done" && draft.id ? (
        <RequestDoneStep
          requestId={draft.id}
          recipient={recipient}
          payerLabel={recipient?.display_name ?? draft.q}
          amountMinor={amountMinor}
          currency="ETB"
          note={draft.note}
        />
      ) : null}
    </div>
  );
}

function LookupWait({ loading, onBack }: { loading: boolean; onBack: () => void }) {
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Finding the person who should pay">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-body text-ink-muted">Find who should pay before entering an amount.</p>
      <Button type="button" variant="outline" onClick={onBack}>
        Search again
      </Button>
    </div>
  );
}

export function RequestFlowSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading request">
      <Skeleton className="h-1 w-full" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
