"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { QrScanner } from "@/components/merchant/qr-scanner";
import { MoneyText } from "@/components/money/money-text";
import { SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { Keypad } from "@/components/send/keypad";
import { PinSheet } from "@/components/send/pin-sheet";
import { ProblemScreen } from "@/components/send/problem-screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { homeKeys } from "@/hooks/use-home-data";
import { REVIEW_SENTENCE } from "@/lib/activity/review-copy";
import { ApiError, type Problem } from "@/lib/api/problem";
import {
  MERCHANT_CATEGORIES,
  payMerchant,
  previewMerchantPayment,
  type MerchantPaymentPreview,
  type MerchantPaymentResult,
} from "@/lib/merchant/api";
import { describeMerchantProblem } from "@/lib/merchant/problems";
import { parseMerchantTarget, type MerchantTarget } from "@/lib/merchant/target";
import {
  browserAttemptStore,
  createAttemptSession,
  newIdempotencyKey,
  type AttemptFingerprint,
} from "@/lib/send/attempt";
import { appendAmountDigit, backspaceAmount, minorFromDigits } from "@/lib/send/amount";
import { isInlinePinProblem, type ProblemView } from "@/lib/send/problems";
import { createSingleFlight } from "@/lib/send/single-flight";

const PAY_ATTEMPT_KEY = "twofold.merchant-pay.attempt.v1";

type Step = "find" | "amount" | "review" | "pin" | "done";

function toProblem(err: unknown): Problem {
  if (err instanceof ApiError) return err.problem;
  return { status: 0, title: "Network", code: "network", detail: "Twofold did not answer." };
}

function targetKey(target: MerchantTarget): string {
  return target.kind === "payload" ? target.payload : `code:${target.code}`;
}

function categoryLabel(value: string): string {
  return MERCHANT_CATEGORIES.find((c) => c.value === value)?.label ?? "Shop";
}

export function MerchantPayFlow() {
  const router = useRouter();
  const qc = useQueryClient();
  const { ready, isAuthenticated } = useSessionGate();

  const [step, setStep] = useState<Step>("find");
  const [target, setTarget] = useState<MerchantTarget | null>(null);
  const [preview, setPreview] = useState<MerchantPaymentPreview | null>(null);
  const [digits, setDigits] = useState("");
  const [typed, setTyped] = useState("");
  const [typedError, setTypedError] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState<null | "resolve" | "pay">(null);
  const [blocker, setBlocker] = useState<Problem | null>(null);
  const [result, setResult] = useState<MerchantPaymentResult | null>(null);

  const flight = useRef(createSingleFlight());
  const attempts = useRef(createAttemptSession(browserAttemptStore(), newIdempotencyKey, PAY_ATTEMPT_KEY));
  const lastPin = useRef("");

  const amountMinor = preview?.amount_fixed ? preview.amount_minor : minorFromDigits(digits);
  const blockerView = blocker ? describeMerchantProblem(blocker) : null;
  const inlinePin = blockerView && isInlinePinProblem(blockerView.code) ? blockerView : null;
  const shownProblem = blockerView && !inlinePin ? blockerView : null;

  useEffect(() => {
    const id = shownProblem ? "send-problem-title" : step === "pin" ? "pin-title" : "pay-title";
    document.getElementById(id)?.focus();
  }, [shownProblem, step]);

  function reset() {
    setStep("find");
    setTarget(null);
    setPreview(null);
    setDigits("");
    setPin("");
    setBlocker(null);
    setResult(null);
  }

  function resolve(next: MerchantTarget, amount?: number) {
    void flight.current.run(async () => {
      setBusy("resolve");
      try {
        const quote = await previewMerchantPayment(next, amount);
        setTarget(next);
        setPreview(quote);
        setBlocker(null);
        setStep(quote.amount_fixed || amount ? "review" : "amount");
      } catch (err) {
        setBlocker(toProblem(err));
      } finally {
        setBusy(null);
      }
    });
  }

  function onScanned(raw: string) {
    const next = parseMerchantTarget(raw);
    if (!next) {
      setBlocker({ status: 422, title: "Invalid", code: "invalid_qr" });
      return;
    }
    resolve(next);
  }

  function onTyped(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = parseMerchantTarget(typed);
    if (!next) {
      setTypedError("A shop code is 8 letters and digits, like 7K2M-9QXA.");
      return;
    }
    setTypedError("");
    resolve(next);
  }

  function fingerprint(): AttemptFingerprint | null {
    if (!target || amountMinor <= 0) return null;
    return { recipient: targetKey(target), amountMinor, feeMinor: 0, note: "" };
  }

  function submit(nextPin: string) {
    const fp = fingerprint();
    if (!target || !fp || busy) return;
    lastPin.current = nextPin;
    const key = attempts.current.ensure(fp);
    void flight.current.run(async () => {
      setBusy("pay");
      try {
        const paid = await payMerchant({ target, amountMinor, pin: nextPin, idempotencyKey: key });
        attempts.current.clear();
        setResult(paid);
        setBlocker(null);
        setStep("done");
        await Promise.allSettled([
          qc.invalidateQueries({ queryKey: homeKeys.wallets }),
          qc.invalidateQueries({ queryKey: homeKeys.recentTxns }),
        ]);
      } catch (err) {
        const problem = toProblem(err);
        if (problem.code === "invalid_pin" || problem.code === "idempotency_key_reused") {
          attempts.current.rotate(fp);
        }
        setPin("");
        setBlocker(problem);
      } finally {
        setBusy(null);
      }
    });
  }

  function onProblemAction(view: ProblemView) {
    setBlocker(null);
    switch (view.action) {
      case "recipient":
        reset();
        return;
      case "amount":
        setStep(preview?.amount_fixed ? "review" : "amount");
        return;
      case "review":
        setStep(preview ? "review" : "find");
        return;
      case "pin":
        setPin("");
        setStep("pin");
        return;
      case "retry":
        if (lastPin.current && step === "pin") submit(lastPin.current);
        return;
      case "set-pin":
        router.push("/pin");
        return;
      case "login":
        router.push("/login?next=/scan");
        return;
      case "home":
        router.push("/");
        return;
    }
  }

  if (!ready) return <MerchantPayFlowSkeleton />;
  if (!isAuthenticated) return <SignInGate title="Pay a shop" next="/scan" />;

  if (shownProblem) {
    return <ProblemScreen view={shownProblem} onAction={() => onProblemAction(shownProblem)} onStartOver={reset} />;
  }

  if (step === "done" && result) {
    const safe = /^TF-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(result.transaction.reference);
    const review = result.transaction.status === "needs_review";
    return (
      <section className="animate-fade-up space-y-4" aria-labelledby="pay-title">
        <p
          className={
            review
              ? "text-caption font-semibold text-warning"
              : "text-caption font-semibold uppercase tracking-[0.14em] text-highland"
          }
        >
          {review ? "Needs a quick review" : "Paid"}
        </p>
        <h1 id="pay-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          {review ? "Held" : `${result.merchant.display_name} has it`}
        </h1>
        <MoneyText
          minor={result.transaction.amount_minor}
          currency={result.transaction.currency}
          className="text-amount-lg text-highland"
        />
        <p className="max-w-sm text-body text-ink-muted">
          {review
            ? `${REVIEW_SENTENCE} The amount stays reserved until we finish it or put it back.`
            : "No fee for you. A second tap will not charge again."}
        </p>
        {safe ? (
          <Link
            href={`/activity/${encodeURIComponent(result.transaction.reference)}`}
            className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground"
          >
            View receipt
          </Link>
        ) : null}
        <Button type="button" variant="outline" className="w-full" onClick={reset}>
          Pay another shop
        </Button>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <div
        className={step === "pin" ? "pointer-events-none opacity-40" : undefined}
        aria-hidden={step === "pin" ? true : undefined}
        inert={step === "pin"}
      >
        {step === "find" ? (
          <section className="space-y-5" aria-labelledby="pay-title">
            <div className="space-y-1">
              <h1 id="pay-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
                Pay a shop
              </h1>
              <p className="text-body text-ink-muted">
                Scan the shop&apos;s QR, or type the code printed under it. Twofold checks the code before you pay.
              </p>
            </div>

            <QrScanner onDetected={onScanned} />

            <form className="space-y-2" onSubmit={onTyped} noValidate>
              <Label htmlFor="merchant-code">Shop code</Label>
              <Input
                id="merchant-code"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder="7K2M-9QXA"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-invalid={typedError ? true : undefined}
                aria-describedby={typedError ? "merchant-code-error" : undefined}
                className="font-mono uppercase tracking-widest"
              />
              {typedError ? (
                <p id="merchant-code-error" className="text-caption text-danger">
                  {typedError}
                </p>
              ) : null}
              <Button type="submit" className="w-full" size="lg" disabled={busy !== null || !typed.trim()}>
                {busy === "resolve" ? "Checking…" : "Find shop"}
              </Button>
            </form>
          </section>
        ) : null}

        {step === "amount" && preview && target ? (
          <section className="space-y-5" aria-labelledby="pay-title">
            <MerchantHeading preview={preview} />
            <div className="text-center">
              <MoneyText minor={amountMinor} currency={preview.currency} className="text-amount-lg text-ink" live />
            </div>
            <Keypad
              label="Amount keypad"
              disabled={busy !== null}
              onDigit={(d) => setDigits((cur) => appendAmountDigit(cur, d))}
              onBackspace={() => setDigits((cur) => backspaceAmount(cur))}
            />
            <Button
              type="button"
              className="w-full"
              size="lg"
              disabled={amountMinor <= 0 || busy !== null}
              onClick={() => resolve(target, amountMinor)}
            >
              {busy === "resolve" ? "Checking…" : "Review"}
            </Button>
            <Button type="button" variant="outline" className="w-full" onClick={reset}>
              Choose another shop
            </Button>
          </section>
        ) : null}

        {(step === "review" || step === "pin") && preview ? (
          <section className="space-y-5" aria-labelledby="pay-title">
            <MerchantHeading preview={preview} />
            <dl className="space-y-2">
              <Row label="The shop receives">
                <MoneyText minor={amountMinor} currency={preview.currency} className="text-amount text-ink" />
              </Row>
              <Row label="Fee">
                <span className="text-body font-semibold text-ink">Free — the shop pays it</span>
              </Row>
              <div className="flex items-end justify-between gap-3 border-t border-line pt-3">
                <dt className="text-body font-semibold text-ink">You pay</dt>
                <dd>
                  <MoneyText minor={amountMinor} currency={preview.currency} className="text-amount-lg text-highland" />
                </dd>
              </div>
            </dl>
            {preview.amount_fixed ? (
              <p className="text-caption text-ink-muted">This code is signed for this amount. It cannot be changed.</p>
            ) : null}
            <Button type="button" className="w-full" size="lg" disabled={busy !== null} onClick={() => setStep("pin")}>
              Pay
            </Button>
            {!preview.amount_fixed ? (
              <Button type="button" variant="outline" className="w-full" onClick={() => setStep("amount")}>
                Change amount
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="w-full" onClick={reset}>
              Cancel
            </Button>
          </section>
        ) : null}
      </div>

      {step === "pin" ? (
        <PinSheet
          sending={busy === "pay"}
          pinLength={pin.length}
          problem={inlinePin}
          closeLabel="Back to the payment"
          onDigit={(digit) => {
            if (busy || blocker || pin.length >= 4) return;
            const next = `${pin}${digit}`.slice(0, 4);
            setPin(next);
            if (next.length === 4) submit(next);
          }}
          onBackspace={() => {
            if (busy || blocker) return;
            setPin((current) => current.slice(0, -1));
          }}
          onClose={() => {
            if (busy) return;
            setStep("review");
          }}
          onDismissProblem={() => {
            setBlocker(null);
            setPin("");
          }}
        />
      ) : null}
    </div>
  );
}

function MerchantHeading({ preview }: { preview: MerchantPaymentPreview }) {
  return (
    <div className="space-y-1">
      <p className="text-caption font-semibold uppercase tracking-[0.14em] text-highland">
        {categoryLabel(preview.merchant.category)}
      </p>
      <h1 id="pay-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
        {preview.merchant.display_name}
      </h1>
      <p className="font-mono text-caption text-ink-muted">Code {preview.merchant.code}</p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-body text-ink-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function MerchantPayFlowSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}
