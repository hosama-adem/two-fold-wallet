"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { FlowSkeleton, SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { Keypad } from "@/components/send/keypad";
import { ApiError } from "@/lib/api/problem";
import { changePin } from "@/lib/profile/api";
import {
  pinStepKeypadLabel,
  pinStepPrompt,
  resolvePinStep,
  type PinStep,
} from "@/lib/profile/pin-step";
import { describeSendProblem } from "@/lib/send/problems";
import { cn } from "@/lib/utils";

type PinProblem = {
  title: string;
  body: string;
  locked: boolean;
};

function pinChangeProblem(err: ApiError): PinProblem {
  const code = err.problem.code ?? "";
  if (code === "pin_locked") {
    return {
      title: "PIN is locked",
      body: "Too many wrong PINs. Changing it is paused until the lock lifts.",
      locked: true,
    };
  }
  if (code === "invalid_pin") {
    const view = describeSendProblem(err.problem);
    return { title: view.title, body: view.body, locked: false };
  }
  return {
    title: "PIN was not changed",
    body: err.problem.detail?.trim() || "Nothing changed. Try again.",
    locked: false,
  };
}

export function PinChange() {
  const router = useRouter();
  const params = useSearchParams();
  const { ready, isAuthenticated } = useSessionGate();
  const [current, setCurrent] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [digits, setDigits] = useState("");
  const [problem, setProblem] = useState<PinProblem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const step = resolvePinStep(params.get("step"), current.length, nextPin.length);

  useEffect(() => {
    const raw = params.get("step");
    if (raw && step === "current" && raw !== "current") {
      router.replace("/profile/pin");
    }
  }, [params, router, step]);

  if (!ready) return <FlowSkeleton label="Loading PIN" />;
  if (!isAuthenticated) return <SignInGate title="Change your PIN" next="/profile/pin" />;

  if (done) {
    return (
      <section className="space-y-4" aria-labelledby="pin-done-title">
        <h1 id="pin-done-title" className="font-display text-title text-ink">
          PIN changed
        </h1>
        <p className="text-body text-ink-muted">Your new PIN is the one that sends money.</p>
        <Link
          href="/profile"
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Back to profile
        </Link>
      </section>
    );
  }

  function go(next: PinStep) {
    router.replace(next === "current" ? "/profile/pin" : `/profile/pin?step=${next}`);
  }

  function back() {
    setDigits("");
    setNotice(null);
    if (step === "confirm") {
      setNextPin("");
      go("next");
      return;
    }
    setCurrent("");
    setNextPin("");
    go("current");
  }

  async function submit(oldPin: string, pin: string) {
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      await changePin(oldPin, pin);
      setCurrent("");
      setNextPin("");
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError) {
        const next = pinChangeProblem(err);
        setProblem(next);
        if (next.locked) return;
        if (err.problem.code === "invalid_pin") {
          setCurrent("");
          setNextPin("");
          setDigits("");
          go("current");
        }
        return;
      }
      setProblem({
        title: "PIN was not changed",
        body: "Nothing changed. Try again.",
        locked: false,
      });
    } finally {
      setBusy(false);
    }
  }

  function onDigit(digit: string) {
    if (busy || problem?.locked || digits.length >= 4) return;
    setNotice(null);
    setProblem(null);
    const next = `${digits}${digit}`;
    if (next.length < 4) {
      setDigits(next);
      return;
    }
    setDigits("");
    if (step === "current") {
      setCurrent(next);
      go("next");
      return;
    }
    if (step === "next") {
      if (next === current) {
        setNotice("Choose a different PIN.");
        return;
      }
      setNextPin(next);
      go("confirm");
      return;
    }
    if (next !== nextPin) {
      setNotice("Those two PINs differ.");
      return;
    }
    void submit(current, next);
  }

  return (
    <section className="space-y-6" aria-labelledby="pin-title">
      <div className="space-y-2">
        <h1 id="pin-title" className="font-display text-title text-ink">
          Change your PIN
        </h1>
        <p className="text-body text-ink-muted">Four digits. This sends money. It does not sign you in.</p>
        <p className="text-body text-ink">{pinStepPrompt(step)}</p>
      </div>

      {problem ? (
        <div role="alert" className="space-y-1">
          <p className="text-body font-semibold text-ink">{problem.title}</p>
          <p className="text-body text-ink-muted">{problem.body}</p>
          {problem.locked ? (
            <Link href="/" className="inline-flex h-11 items-center text-body font-semibold text-highland">
              Back home
            </Link>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <p role="alert" className="text-body text-ink">
          {notice}
        </p>
      ) : null}

      {problem?.locked ? null : (
        <>
          <div className="flex justify-center gap-3" aria-hidden>
            {Array.from({ length: 4 }, (_, index) => (
              <span
                key={index}
                className={cn(
                  "h-3 w-3 rounded-full",
                  index < digits.length ? "bg-highland" : "border border-line bg-surface",
                )}
              />
            ))}
          </div>
          <p className="sr-only">
            {digits.length} of 4 digits
          </p>
          <Keypad
            label={pinStepKeypadLabel(step)}
            disabled={busy}
            onDigit={onDigit}
            onBackspace={() => setDigits((value) => value.slice(0, -1))}
          />
        </>
      )}

      {step === "current" ? (
        <Link href="/profile" className="inline-flex h-11 items-center text-body font-semibold text-highland">
          Back to profile
        </Link>
      ) : (
        <button
          type="button"
          onClick={back}
          className="inline-flex h-11 items-center text-body font-semibold text-highland"
        >
          Back
        </button>
      )}
    </section>
  );
}
