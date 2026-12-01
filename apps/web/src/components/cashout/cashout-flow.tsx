"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { FlowSkeleton, SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { StatusTimeline } from "@/components/money-status/status-timeline";
import { MoneyText } from "@/components/money/money-text";
import { CashOutAmountStep } from "@/components/cashout/amount-step";
import { DestinationStep } from "@/components/cashout/destination-step";
import { CashOutReviewStep } from "@/components/cashout/review-step";
import { PinSheet } from "@/components/send/pin-sheet";
import { ProblemScreen } from "@/components/send/problem-screen";
import { Button } from "@/components/ui/button";
import { homeKeys, useMe, useWallets } from "@/hooks/use-home-data";
import { ApiError, type Problem } from "@/lib/api/problem";
import {
  createDestination,
  createWithdrawal,
  getWithdrawal,
  listDestinations,
  type Withdrawal,
} from "@/lib/cashout/api";
import { cashOutFeeMinor, parseFeeChangedMinor } from "@/lib/cashout/fee";
import {
  buildCashOutHref,
  parseCashOutSearch,
  previousCashOutStep,
  resolveCashOutStep,
  type CashOutDraft,
  type CashOutStep,
} from "@/lib/cashout/query";
import { cashOutStatusCopy, cashOutTimeline } from "@/lib/money-status/copy";
import { isFinalStatus, pollUntilFinal } from "@/lib/money-status/poll";
import { minorFromDigits } from "@/lib/send/amount";
import {
  browserAttemptStore,
  createAttemptSession,
  newIdempotencyKey,
} from "@/lib/send/attempt";
import { describeSendProblem, isInlinePinProblem, type ProblemView } from "@/lib/send/problems";
import { createSingleFlight } from "@/lib/send/single-flight";

const ATTEMPT_KEY = "twofold.cashout.attempt.v1";

function toProblem(err: unknown): Problem {
  if (err instanceof ApiError) return err.problem;
  return {
    status: 0,
    title: "Network",
    code: "network",
    detail: "Twofold did not answer.",
  };
}

export function CashOutFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const search = params.toString();
  const draft = useMemo(() => parseCashOutSearch(search), [search]);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const { ready, isAuthenticated } = useSessionGate();
  const [digits, setDigits] = useState(draft.amount);
  const [pin, setPin] = useState("");
  const [sending, setSending] = useState(false);
  const [blocker, setBlocker] = useState<Problem | null>(null);
  const [feeOverride, setFeeOverride] = useState<number | null>(null);
  const [live, setLive] = useState<Withdrawal | null>(null);
  const [polling, setPolling] = useState(false);

  const writtenAmount = useRef(draft.amount);
  const flight = useRef(createSingleFlight());
  const attempts = useRef(
    createAttemptSession(browserAttemptStore(), newIdempotencyKey, ATTEMPT_KEY),
  );
  const lastPin = useRef("");
  const qc = useQueryClient();

  const wallets = useWallets(isAuthenticated);
  const me = useMe(isAuthenticated);
  const destinations = useQuery({
    queryKey: ["payout-destinations"],
    enabled: isAuthenticated,
    queryFn: listDestinations,
  });

  const amountMinor = minorFromDigits(digits);
  const step = draft.step;
  const nextPath = search ? `/cash-out?${search}` : "/cash-out";
  const tier = me.data?.kyc_tier ?? 0;
  const feeMinor = feeOverride ?? cashOutFeeMinor(tier);
  const destination =
    destinations.data?.find((item) => item.id === draft.destinationId) ?? null;
  const canWithdraw = me.data?.limits?.caps.can_withdraw ?? false;
  const wallet = wallets.data?.wallets[0];

  useEffect(() => {
    const resolved = resolveCashOutStep(draft);
    if (resolved !== draft.step) {
      router.replace(buildCashOutHref({ step: resolved }, draft));
    }
  }, [draft, router]);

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

  useEffect(() => {
    if (step !== "status" || !draft.id || !isAuthenticated) return;
    const controller = new AbortController();
    let cancelled = false;

    void (async () => {
      setPolling(true);
      try {
        const final = await pollUntilFinal({
          signal: controller.signal,
          fetch: () => getWithdrawal(draft.id),
          getStatus: (value) => value.status,
          onUpdate: (value) => {
            if (!cancelled) setLive(value);
          },
        });
        if (!cancelled) {
          setLive(final);
          await Promise.allSettled([
            qc.invalidateQueries({ queryKey: homeKeys.wallets }),
            qc.invalidateQueries({ queryKey: homeKeys.recentTxns }),
            qc.invalidateQueries({ queryKey: homeKeys.me }),
          ]);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!cancelled) setBlocker(toProblem(err));
      } finally {
        if (!cancelled) setPolling(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [step, draft.id, isAuthenticated, qc]);

  function remember(patch: Partial<CashOutDraft>) {
    draftRef.current = { ...draftRef.current, ...patch };
  }

  function go(next: CashOutStep, extra?: Partial<CashOutDraft>, mode: "push" | "replace" = "push") {
    const href = buildCashOutHref({ step: next, ...extra }, draftRef.current);
    if (mode === "replace") router.replace(href);
    else router.push(href);
  }

  function applyDigits(next: string) {
    writtenAmount.current = next;
    setDigits(next);
    remember({ amount: next, step: "amount" });
    router.replace(buildCashOutHref({ step: "amount", amount: next }, draftRef.current));
  }

  function onBack() {
    const prev = previousCashOutStep(step);
    if (!prev) {
      router.push("/");
      return;
    }
    go(prev, { amount: writtenAmount.current }, "replace");
  }

  function submit(nextPin: string) {
    if (!draft.destinationId || amountMinor <= 0 || sending) return;
    const fp = {
      recipient: draft.destinationId,
      amountMinor,
      feeMinor,
      note: "",
    };
    lastPin.current = nextPin;
    const key = attempts.current.ensure(fp);
    void flight.current.run(async () => {
      setSending(true);
      try {
        const result = await createWithdrawal({
          destinationId: draft.destinationId,
          amountMinor,
          pin: nextPin,
          expectedFeeMinor: feeMinor,
          idempotencyKey: key,
        });
        attempts.current.clear();
        setLive(result);
        setBlocker(null);
        remember({ id: result.id });
        go("status", { id: result.id, amount: writtenAmount.current }, "replace");
        await Promise.allSettled([
          qc.invalidateQueries({ queryKey: homeKeys.wallets }),
          qc.invalidateQueries({ queryKey: homeKeys.recentTxns }),
          qc.invalidateQueries({ queryKey: homeKeys.me }),
        ]);
      } catch (err) {
        const problem = toProblem(err);
        if (problem.code === "fee_changed") {
          const nextFee = parseFeeChangedMinor(problem.detail);
          if (nextFee != null) setFeeOverride(nextFee);
          attempts.current.rotate(fp);
        }
        if (
          problem.code === "invalid_pin" ||
          problem.code === "idempotency_key_reused"
        ) {
          attempts.current.rotate(fp);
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
        else go("pin", { amount: writtenAmount.current }, "replace");
        return;
      case "amount":
        go("amount", { amount: writtenAmount.current }, "replace");
        return;
      case "review":
        go("review", { amount: writtenAmount.current }, "replace");
        return;
      case "pin":
        setPin("");
        if (step !== "pin") go("pin", { amount: writtenAmount.current });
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
        go("review", { amount: writtenAmount.current }, "replace");
    }
  }

  if (!ready) return <FlowSkeleton label="Loading cash-out" />;
  if (!isAuthenticated) return <SignInGate title="Cash out" next={nextPath} />;

  const blockerView = blocker ? describeSendProblem(blocker) : null;
  const inlinePin = blockerView && isInlinePinProblem(blockerView.code) ? blockerView : null;
  const shownProblem = blockerView && !inlinePin && step !== "status" ? blockerView : null;

  const status = live?.status ?? "processing";
  const copy = cashOutStatusCopy(status);
  const timeline = cashOutTimeline(status);
  const showBack = step === "amount" || step === "review";

  return (
    <div className="space-y-5">
      {showBack && !shownProblem ? (
        <button type="button" onClick={onBack} className="text-caption font-semibold text-highland">
          Back
        </button>
      ) : null}

      {shownProblem ? (
        <ProblemScreen view={shownProblem} onAction={() => onProblemAction(shownProblem)} />
      ) : null}

      {!shownProblem && step === "destination" ? (
        <DestinationStep
          items={destinations.data ?? []}
          loading={destinations.isLoading}
          selectedId={draft.destinationId}
          onSelect={(id) => {
            remember({ destinationId: id, step: "destination" });
            router.replace(
              buildCashOutHref({ step: "destination", destinationId: id }, draftRef.current),
            );
          }}
          onContinue={() => go("amount", { amount: digits })}
          onCreate={async (input) => {
            const created = await createDestination(input);
            await destinations.refetch();
            remember({ destinationId: created.id });
            router.replace(
              buildCashOutHref(
                { step: "destination", destinationId: created.id },
                draftRef.current,
              ),
            );
          }}
        />
      ) : null}

      {!shownProblem && step === "amount" && destination ? (
        <CashOutAmountStep
          destination={destination}
          digits={digits}
          onDigits={applyDigits}
          currency={wallet?.currency ?? "ETB"}
          feeMinor={feeMinor}
          availableMinor={wallet?.available_balance_minor ?? null}
          canWithdraw={canWithdraw}
          onContinue={() => go("review", { amount: writtenAmount.current })}
        />
      ) : null}

      {!shownProblem && (step === "review" || step === "pin") && destination ? (
        <div
          className={step === "pin" ? "pointer-events-none opacity-40" : undefined}
          aria-hidden={step === "pin" ? true : undefined}
          inert={step === "pin"}
        >
          <CashOutReviewStep
            destination={destination}
            amountMinor={amountMinor}
            feeMinor={feeMinor}
            currency={wallet?.currency ?? "ETB"}
            onContinue={() => go("pin", { amount: writtenAmount.current })}
          />
        </div>
      ) : null}

      {!shownProblem && step === "pin" && destination ? (
        <PinSheet
          sending={sending}
          pinLength={pin.length}
          problem={inlinePin}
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
            go("review", { amount: writtenAmount.current }, "replace");
          }}
          onDismissProblem={() => {
            setBlocker(null);
            setPin("");
          }}
        />
      ) : null}

      {step === "status" ? (
        <StatusTimeline
          copy={copy}
          steps={timeline}
          polling={polling && !isFinalStatus(status)}
          reference={live?.reference}
          amountSlot={
            live ? (
              <div className="space-y-1">
                <MoneyText
                  minor={live.amount_minor}
                  currency={live.currency}
                  className="text-amount-lg text-ink"
                />
                <p className="text-caption text-ink-muted">
                  Fee{" "}
                  <MoneyText
                    minor={live.fee_minor}
                    currency={live.currency}
                    className="text-caption text-ink"
                  />
                </p>
              </div>
            ) : null
          }
          actions={
            <div className="space-y-3">
              {isFinalStatus(status) ? (
                <>
                  {status === "failed" ? (
                    <p className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-body text-ink" role="status">
                      The hold is released. Check Home — your available balance should match what you had before this attempt.
                    </p>
                  ) : null}
                  {live?.reference ? (
                    <Link
                      href={`/activity/${encodeURIComponent(live.reference)}`}
                      className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
                    >
                      View receipt
                    </Link>
                  ) : null}
                  <Link
                    href="/"
                    className="inline-flex h-11 w-full items-center justify-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink"
                  >
                    Home
                  </Link>
                  <Link
                    href="/cash-out"
                    className="block text-center text-caption font-semibold text-highland"
                  >
                    Cash out again
                  </Link>
                </>
              ) : (
                <Button type="button" variant="outline" className="w-full" disabled>
                  Waiting for the provider…
                </Button>
              )}
            </div>
          }
        />
      ) : null}
    </div>
  );
}
