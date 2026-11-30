"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { FlowSkeleton, SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { StatusTimeline } from "@/components/money-status/status-timeline";
import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { ConfirmStep } from "@/components/topup/confirm-step";
import { CheckoutStep } from "@/components/topup/checkout-step";
import { TopUpAmountStep } from "@/components/topup/amount-step";
import { ProviderStep } from "@/components/topup/provider-step";
import { homeKeys } from "@/hooks/use-home-data";
import { ApiError } from "@/lib/api/problem";
import { topUpStatusCopy, topUpTimeline } from "@/lib/money-status/copy";
import { isFinalStatus, pollUntilFinal } from "@/lib/money-status/poll";
import { minorFromDigits } from "@/lib/send/amount";
import {
  browserAttemptStore,
  createAttemptSession,
  newIdempotencyKey,
} from "@/lib/send/attempt";
import { createSingleFlight } from "@/lib/send/single-flight";
import { createTopUp, getTopUp, type TopUp } from "@/lib/topup/api";
import {
  buildTopUpHref,
  parseTopUpSearch,
  previousTopUpStep,
  providerLabel,
  resolveTopUpStep,
  type TopUpDraft,
  type TopUpProvider,
  type TopUpStep,
} from "@/lib/topup/query";

const ATTEMPT_KEY = "twofold.topup.attempt.v1";

export function TopUpFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const search = params.toString();
  const draft = useMemo(() => parseTopUpSearch(search), [search]);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const { ready, isAuthenticated } = useSessionGate();
  const [digits, setDigits] = useState(draft.amount);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkoutRef, setCheckoutRef] = useState("");
  const [live, setLive] = useState<TopUp | null>(null);
  const [polling, setPolling] = useState(false);

  const writtenAmount = useRef(draft.amount);
  const flight = useRef(createSingleFlight());
  const attempts = useRef(
    createAttemptSession(browserAttemptStore(), newIdempotencyKey, ATTEMPT_KEY),
  );
  const qc = useQueryClient();

  const amountMinor = minorFromDigits(digits);
  const step = draft.step;
  const nextPath = search ? `/top-up?${search}` : "/top-up";

  useEffect(() => {
    const resolved = resolveTopUpStep(draft);
    if (resolved !== draft.step) {
      router.replace(buildTopUpHref({ step: resolved }, draft));
    }
  }, [draft, router]);

  useEffect(() => {
    if (draft.amount !== writtenAmount.current) {
      writtenAmount.current = draft.amount;
      setDigits(draft.amount);
    }
  }, [draft.amount]);

  const statusQuery = useQuery({
    queryKey: ["topup", draft.id],
    enabled: isAuthenticated && Boolean(draft.id) && (step === "checkout" || step === "status"),
    queryFn: () => getTopUp(draft.id),
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (statusQuery.data) {
      setLive(statusQuery.data);
      setCheckoutRef(statusQuery.data.provider_ref);
    }
  }, [statusQuery.data]);

  useEffect(() => {
    if (step !== "status" || !draft.id || !isAuthenticated) return;
    const controller = new AbortController();
    let cancelled = false;

    void (async () => {
      setPolling(true);
      try {
        const final = await pollUntilFinal({
          signal: controller.signal,
          fetch: () => getTopUp(draft.id),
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
        if (!cancelled && err instanceof ApiError) {
          setError(err.problem.detail || err.message);
        }
      } finally {
        if (!cancelled) setPolling(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [step, draft.id, isAuthenticated, qc]);

  function remember(patch: Partial<TopUpDraft>) {
    draftRef.current = { ...draftRef.current, ...patch };
  }

  function go(next: TopUpStep, extra?: Partial<TopUpDraft>, mode: "push" | "replace" = "push") {
    const href = buildTopUpHref({ step: next, ...extra }, draftRef.current);
    if (mode === "replace") router.replace(href);
    else router.push(href);
  }

  function applyDigits(next: string) {
    writtenAmount.current = next;
    setDigits(next);
    remember({ amount: next, step: "amount" });
    router.replace(buildTopUpHref({ step: "amount", amount: next }, draftRef.current));
  }

  function onBack() {
    const prev = previousTopUpStep(step);
    if (!prev) {
      router.push("/");
      return;
    }
    go(prev, { amount: writtenAmount.current }, "replace");
  }

  function startCheckout() {
    if (!draft.provider || amountMinor <= 0 || submitting) return;
    const fp = {
      recipient: draft.provider,
      amountMinor,
      feeMinor: 0,
      note: "",
    };
    const key = attempts.current.ensure(fp);
    void flight.current.run(async () => {
      setSubmitting(true);
      setError(null);
      try {
        const result = await createTopUp({
          provider: draft.provider as TopUpProvider,
          amountMinor,
          idempotencyKey: key,
        });
        attempts.current.clear();
        setLive(result.top_up);
        setCheckoutRef(result.checkout.provider_ref || result.top_up.provider_ref);
        remember({ id: result.top_up.id, amount: writtenAmount.current });
        go("checkout", { id: result.top_up.id, amount: writtenAmount.current }, "replace");
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.code === "idempotency_key_reused") {
            attempts.current.rotate(fp);
          }
          setError(err.problem.detail || err.message);
        } else {
          setError("Could not start the top-up.");
        }
      } finally {
        setSubmitting(false);
      }
    });
  }

  if (!ready) return <FlowSkeleton label="Loading top-up" />;
  if (!isAuthenticated) return <SignInGate title="Top up" next={nextPath} />;

  const showBack = step === "amount" || step === "confirm";
  const status = live?.status ?? "pending";
  const copy = topUpStatusCopy(status);
  const timeline = topUpTimeline(status, providerLabel(live?.provider || draft.provider));

  return (
    <div className="space-y-5">
      {showBack ? (
        <button type="button" onClick={onBack} className="text-caption font-semibold text-highland">
          Back
        </button>
      ) : null}

      {step === "provider" ? (
        <ProviderStep
          value={draft.provider}
          onSelect={(provider) => {
            remember({ provider, step: "provider" });
            router.replace(buildTopUpHref({ step: "provider", provider }, draftRef.current));
          }}
          onContinue={() => go("amount", { amount: digits })}
        />
      ) : null}

      {step === "amount" && draft.provider ? (
        <TopUpAmountStep
          provider={draft.provider}
          digits={digits}
          onDigits={applyDigits}
          currency="ETB"
          onContinue={() => go("confirm", { amount: writtenAmount.current })}
        />
      ) : null}

      {step === "confirm" && draft.provider ? (
        <ConfirmStep
          provider={draft.provider}
          amountMinor={amountMinor}
          currency="ETB"
          submitting={submitting}
          error={error}
          onConfirm={startCheckout}
        />
      ) : null}

      {step === "checkout" ? (
        <CheckoutStep
          provider={live?.provider || draft.provider}
          providerRef={checkoutRef || live?.provider_ref || "…"}
          onReturn={() => go("status", { id: draft.id }, "replace")}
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
              <MoneyText
                minor={live.amount_minor}
                currency={live.currency}
                className="text-amount-lg text-ink"
              />
            ) : null
          }
          actions={
            <div className="space-y-3">
              {isFinalStatus(status) ? (
                <>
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
                  <Link href="/top-up" className="block text-center text-caption font-semibold text-highland">
                    Top up again
                  </Link>
                </>
              ) : (
                <Button type="button" variant="outline" className="w-full" disabled>
                  Waiting for the provider…
                </Button>
              )}
              {error ? <p className="text-caption text-danger">{error}</p> : null}
            </div>
          }
        />
      ) : null}
    </div>
  );
}
