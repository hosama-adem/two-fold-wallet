"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { AmountStep } from "@/components/send/amount-step";
import { PinSheet } from "@/components/send/pin-sheet";
import { ProblemScreen } from "@/components/send/problem-screen";
import { RecipientStep } from "@/components/send/recipient-step";
import { ReviewStep } from "@/components/send/review-step";
import { StepRail } from "@/components/send/step-rail";
import { SuccessStep } from "@/components/send/success-step";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useHideBalances } from "@/hooks/use-hide-balances";
import { homeKeys, useMe, useWallets } from "@/hooks/use-home-data";
import { useRecipientLookup, useTransferQuote } from "@/hooks/use-send-quote";
import { ApiError, type Problem } from "@/lib/api/problem";
import { minorFromDigits } from "@/lib/send/amount";
import { createTransfer } from "@/lib/send/api";
import {
  browserAttemptStore,
  createAttemptSession,
  newIdempotencyKey,
  type AttemptFingerprint,
} from "@/lib/send/attempt";
import { describeSendProblem, isInlinePinProblem, type ProblemView } from "@/lib/send/problems";
import { buildSendHref, parseSendSearch, previousStep, resolveStep, type SendDraft, type SendStep } from "@/lib/send/query";
import { createSingleFlight } from "@/lib/send/single-flight";

function toProblem(err: unknown): Problem {
  if (err instanceof ApiError) return err.problem;
  return {
    status: 0,
    title: "Network",
    code: "network",
    detail: "Twofold did not answer.",
  };
}

export function SendFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const search = params.toString();
  const draft = useMemo(() => parseSendSearch(search), [search]);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const { isAuthenticated, refresh } = useAuth();
  const [sessionReady, setSessionReady] = useState(isAuthenticated);
  const [query, setQuery] = useState(draft.q);
  const [digits, setDigits] = useState(draft.amount);
  const [note, setNote] = useState(draft.note);
  const [pin, setPin] = useState("");
  const [sending, setSending] = useState(false);
  const [blocker, setBlocker] = useState<Problem | null>(null);

  const writtenAmount = useRef(draft.amount);
  const writtenNote = useRef(draft.note);
  const flight = useRef(createSingleFlight());
  const attempts = useRef(createAttemptSession(browserAttemptStore(), newIdempotencyKey));
  const lastPin = useRef("");

  const amountMinor = minorFromDigits(digits);
  const step = draft.step;
  const quoteEnabled = step === "amount" || step === "review" || step === "pin" || step === "done";
  const lookup = useRecipientLookup(draft.q);
  const priced = useTransferQuote(draft.q, amountMinor, quoteEnabled && isAuthenticated);
  const wallets = useWallets(isAuthenticated);
  const me = useMe(isAuthenticated);
  const { hidden } = useHideBalances();
  const qc = useQueryClient();

  useEffect(() => {
    if (isAuthenticated) {
      setSessionReady(true);
      return;
    }
    let cancel = false;
    void refresh().finally(() => {
      if (!cancel) setSessionReady(true);
    });
    return () => {
      cancel = true;
    };
  }, [isAuthenticated, refresh]);

  useEffect(() => {
    const resolved = resolveStep(draft);
    if (resolved !== draft.step) {
      router.replace(buildSendHref({ step: resolved }, draft));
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
    setPin("");
  }, [step]);

  const nextPath = search ? `/send?${search}` : "/send";
  const wallet = wallets.data?.wallets[0];
  const currency = priced.quote?.currency ?? wallet?.currency ?? "ETB";
  const inputMatches = query.trim() === draft.q;
  const recipient = inputMatches ? (lookup.data ?? null) : null;
  const lookupProblem =
    inputMatches && lookup.isError ? describeSendProblem(toProblem(lookup.error)) : null;
  const previewProblem = priced.error ? describeSendProblem(toProblem(priced.error)) : null;
  const blockerView = blocker ? describeSendProblem(blocker) : null;
  const inlinePin = blockerView && isInlinePinProblem(blockerView.code) ? blockerView : null;
  const shownProblem =
    blockerView && !inlinePin
      ? blockerView
      : !blocker && (step === "review" || step === "pin") && previewProblem
        ? previewProblem
        : !blocker && step !== "recipient" && step !== "done" && lookup.isError
          ? describeSendProblem(toProblem(lookup.error))
          : null;
  const focusId = shownProblem ? "send-problem-title" : step === "pin" ? "pin-title" : "send-title";

  useEffect(() => {
    document.getElementById(focusId)?.focus();
  }, [focusId]);

  function remember(patch: Partial<SendDraft>) {
    draftRef.current = { ...draftRef.current, ...patch };
  }

  function go(next: SendStep, extra?: Partial<SendDraft>, mode: "push" | "replace" = "push") {
    const href = buildSendHref({ step: next, ...extra }, draftRef.current);
    if (mode === "replace") router.replace(href);
    else router.push(href);
  }

  function onBack() {
    const prev = previousStep(step);
    if (!prev) {
      router.push("/");
      return;
    }
    const extra: Partial<SendDraft> =
      step === "amount"
        ? { amount: writtenAmount.current }
        : step === "review"
          ? { note: writtenNote.current }
          : {};
    go(prev, extra, "replace");
  }

  function applyDigits(next: string) {
    writtenAmount.current = next;
    setDigits(next);
    remember({ amount: next, step: "amount" });
    router.replace(buildSendHref({ step: "amount", amount: next }, draftRef.current));
  }

  function fingerprint(): AttemptFingerprint | null {
    if (!priced.quote) return null;
    return {
      recipient: draft.q,
      amountMinor,
      feeMinor: priced.quote.fee_minor,
      note: note.trim(),
    };
  }

  function submit(nextPin: string) {
    const fp = fingerprint();
    const quote = priced.quote;
    if (!fp || !quote || sending) return;
    lastPin.current = nextPin;
    const key = attempts.current.ensure(fp);
    void flight.current.run(async () => {
      setSending(true);
      try {
        const result = await createTransfer({
          recipient: draft.q,
          amountMinor,
          pin: nextPin,
          note: note.trim(),
          expectedFeeMinor: quote.fee_minor,
          idempotencyKey: key,
        });
        attempts.current.clear();
        await Promise.allSettled([
          qc.invalidateQueries({ queryKey: homeKeys.wallets }),
          qc.invalidateQueries({ queryKey: homeKeys.recentTxns }),
          qc.invalidateQueries({ queryKey: homeKeys.me }),
        ]);
        setBlocker(null);
        router.replace(
          buildSendHref(
            {
              step: "done",
              ref: result.transaction.reference,
              note: note.trim(),
              amount: writtenAmount.current,
              review: result.transaction.status === "needs_review",
            },
            draftRef.current,
          ),
        );
      } catch (err) {
        const problem = toProblem(err);
        if (
          problem.code === "invalid_pin" ||
          problem.code === "idempotency_key_reused" ||
          problem.code === "fee_changed"
        ) {
          attempts.current.rotate(fp);
        }
        if (problem.code === "fee_changed") {
          void priced.refetch();
        }
        setPin("");
        setBlocker(problem);
      } finally {
        setSending(false);
      }
    });
  }

  function onProblemAction(view: ProblemView) {
    setBlocker(null);
    switch (view.action) {
      case "retry":
        if (lastPin.current) submit(lastPin.current);
        else go("pin", { note }, "replace");
        return;
      case "amount":
        go("amount", { amount: digits }, "replace");
        return;
      case "recipient":
        go("recipient", undefined, "replace");
        return;
      case "review":
        void priced.refetch();
        go("review", { note, amount: digits }, "replace");
        return;
      case "pin":
        setPin("");
        if (step !== "pin") go("pin", { note, amount: digits });
        return;
      case "set-pin":
        router.push("/pin");
        return;
      case "home":
        router.push("/");
        return;
      case "login":
        router.push(`/login?next=${encodeURIComponent(nextPath)}`);
        return;
      default:
        go("review", { note }, "replace");
    }
  }

  function startOver() {
    attempts.current.clear();
    setBlocker(null);
    setPin("");
    setNote("");
    setDigits("");
    writtenAmount.current = "";
    router.push("/send");
  }

  if (!sessionReady) return <SendFlowSkeleton />;

  if (!isAuthenticated) {
    return (
      <section className="animate-fade-up space-y-3" aria-labelledby="send-title">
        <h1 id="send-title" className="font-display text-title text-ink">
          Send
        </h1>
        <p className="text-body text-ink-muted">Sign in to pay someone from your available balance.</p>
        <Link
          href={`/login?next=${encodeURIComponent(nextPath)}`}
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Log in
        </Link>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {step !== "done" && !shownProblem ? <StepRail step={step} /> : null}
      {step !== "recipient" && step !== "done" && step !== "pin" && !shownProblem ? (
        <button type="button" onClick={onBack} className="text-caption font-semibold text-highland">
          Back
        </button>
      ) : null}

      {shownProblem ? (
        <ProblemScreen
          view={shownProblem}
          onAction={() => onProblemAction(shownProblem)}
          onStartOver={startOver}
        />
      ) : null}

      {!shownProblem && step === "recipient" ? (
        <RecipientStep
          query={query}
          onQueryChange={setQuery}
          onSearch={(value) => {
            const next = value.trim();
            if (next.length < 3) return;
            if (next === draft.q) {
              void lookup.refetch();
              return;
            }
            remember({ q: next, step: "recipient" });
            router.replace(buildSendHref({ step: "recipient", q: next }, draftRef.current));
          }}
          recipient={recipient}
          searching={lookup.isFetching && inputMatches}
          confirmed={Boolean(recipient)}
          problem={lookupProblem}
          onContinue={() => go("amount", { amount: digits })}
        />
      ) : null}

      {!shownProblem && step === "amount" && recipient ? (
        <AmountStep
          recipient={recipient}
          digits={digits}
          onDigits={applyDigits}
          currency={currency}
          availableMinor={wallet?.available_balance_minor ?? null}
          hiddenBalance={hidden}
          dailyRemainingMinor={me.data?.limits?.daily_remaining_minor ?? null}
          feeMinor={priced.quote?.fee_minor ?? null}
          totalMinor={priced.quote?.total_debit_minor ?? null}
          feePending={priced.quoting}
          problem={step === "amount" ? previewProblem : null}
          onContinue={() => go("review", { amount: writtenAmount.current })}
        />
      ) : null}

      {!shownProblem && step === "amount" && !recipient ? (
        <LookupWait
          loading={lookup.isLoading || lookup.isFetching}
          onBack={() => go("recipient", undefined, "replace")}
        />
      ) : null}

      {!shownProblem && (step === "review" || step === "pin") && recipient ? (
        <div
          className={step === "pin" ? "pointer-events-none opacity-40" : undefined}
          aria-hidden={step === "pin" ? true : undefined}
          inert={step === "pin"}
        >
          <ReviewStep
            recipient={recipient}
            currency={currency}
            amountMinor={amountMinor}
            feeMinor={priced.quote?.fee_minor ?? null}
            totalMinor={priced.quote?.total_debit_minor ?? null}
            feePending={priced.quoting}
            note={note}
            onNote={(next) => {
              writtenNote.current = next;
              setNote(next);
              remember({ note: next, step: "review" });
              router.replace(
                buildSendHref({ step: "review", note: next, amount: digits }, draftRef.current),
              );
            }}
            onContinue={() => go("pin", { note: writtenNote.current.trim(), amount: writtenAmount.current })}
          />
        </div>
      ) : null}

      {!shownProblem && step === "pin" && recipient ? (
        <PinSheet
          sending={sending}
          pinLength={pin.length}
          problem={blockerView && isInlinePinProblem(blockerView.code) ? blockerView : null}
          onDigit={(digit) => {
            if (sending || blocker || pin.length >= 4) return;
            const next = `${pin}${digit}`.slice(0, 4);
            setPin(next);
            if (next.length === 4) submit(next);
          }}
          onBackspace={() => {
            if (sending || blocker) return;
            setPin((current) => current.slice(0, -1));
          }}
          onClose={() => {
            if (sending) return;
            go("review", { note, amount: digits }, "replace");
          }}
          onDismissProblem={() => {
            setBlocker(null);
            setPin("");
          }}
        />
      ) : null}

      {step === "done" && draft.ref ? (
        <SuccessStep
          reference={draft.ref}
          recipient={recipient}
          amountMinor={amountMinor}
          feeMinor={priced.quote?.fee_minor ?? null}
          currency={currency}
          review={draft.review}
        />
      ) : null}
    </div>
  );
}

function LookupWait({ loading, onBack }: { loading: boolean; onBack: () => void }) {
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Finding recipient">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-body text-ink-muted">Find who you are paying before entering an amount.</p>
      <Button type="button" variant="outline" onClick={onBack}>
        Search again
      </Button>
    </div>
  );
}

export function SendFlowSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading send">
      <Skeleton className="h-1 w-full" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
