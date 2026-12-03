"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, ShieldCheck, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { QrCode } from "@/components/auth/qr-code";
import { Button, Field, FormError, Input } from "@/components/ui";
import { enrolTotp, login, verifyTotp, type SignedIn } from "@/lib/api";
import { describeProblem } from "@/lib/problem";
import { groupSecret, isCompleteCode, sanitizeCode } from "@/lib/totp";

type Step =
  | { kind: "password" }
  | { kind: "enrol"; challenge: string; secret: string; uri: string }
  | { kind: "verify"; challenge: string };

export function SignIn() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [notice, setNotice] = useState<string | null>(null);

  function restart(message: string | null) {
    setNotice(message);
    setStep({ kind: "password" });
  }

  function signedIn(session: SignedIn) {
    queryClient.setQueryData(["staff", "me"], session.staff);
    router.replace("/");
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative hidden overflow-hidden bg-rail px-12 py-14 text-rail-ink lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              "radial-gradient(700px 420px at 0% 0%, rgba(184,137,59,0.22), transparent 60%), radial-gradient(600px 400px at 100% 100%, rgba(61,154,120,0.18), transparent 60%)",
          }}
        />
        <div className="relative">
          <p className="font-mono text-caption uppercase tracking-[0.2em] text-rail-muted">Twofold · Staff only</p>
          <h1 className="mt-6 max-w-sm font-display text-display text-rail-ink">The console has its own door.</h1>
          <p className="mt-4 max-w-sm text-body text-rail-muted">
            Staff accounts are separate from customer accounts. A customer sign-in never opens anything here.
          </p>
        </div>
        <ul className="relative space-y-4 text-caption text-rail-muted">
          <li className="flex items-start gap-3">
            <KeyRound aria-hidden className="mt-0.5 h-4 w-4 text-copper" />
            Password, then a 6-digit code from your authenticator app.
          </li>
          <li className="flex items-start gap-3">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 text-copper" />
            Each code works once. Five misses lock sign-in for 15 minutes.
          </li>
          <li className="flex items-start gap-3">
            <Smartphone aria-hidden className="mt-0.5 h-4 w-4 text-copper" />
            Sessions last 30 minutes. Every action is recorded against your name.
          </li>
        </ul>
      </aside>

      <main className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <p className="font-mono text-caption uppercase tracking-[0.2em] text-ink-muted lg:hidden">
            Twofold · Staff only
          </p>
          {step.kind === "password" ? (
            <PasswordStep
              notice={notice}
              onNext={(next) => {
                setNotice(null);
                if (next.next === "enrol" && next.enrolment) {
                  setStep({
                    kind: "enrol",
                    challenge: next.challenge_token,
                    secret: next.enrolment.secret,
                    uri: next.enrolment.otpauth_uri,
                  });
                } else {
                  setStep({ kind: "verify", challenge: next.challenge_token });
                }
              }}
            />
          ) : (
            <CodeStep
              key={step.challenge}
              step={step}
              onRestart={restart}
              onSignedIn={signedIn}
            />
          )}
        </div>
      </main>
    </div>
  );
}

function PasswordStep({
  notice,
  onNext,
}: {
  notice: string | null;
  onNext: (step: Awaited<ReturnType<typeof login>>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(notice);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      onNext(await login(String(form.get("email") ?? ""), String(form.get("password") ?? "")));
    } catch (err) {
      setError(describeProblem(err).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      <header className="space-y-2">
        <h2 className="font-display text-title text-ink">Sign in to the console</h2>
        <p className="text-body text-ink-muted">Use your work email. Customer phone numbers do not work here.</p>
      </header>
      <FormError message={error} />
      <Field id="email" label="Work email">
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Field id="password" label="Password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Button type="submit" busy={busy} className="w-full">
        {busy ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}

function CodeStep({
  step,
  onRestart,
  onSignedIn,
}: {
  step: Exclude<Step, { kind: "password" }>;
  onRestart: (message: string | null) => void;
  onSignedIn: (session: SignedIn) => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const enrolling = step.kind === "enrol";

  async function submit(value: string) {
    if (!isCompleteCode(value) || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const session = enrolling ? await enrolTotp(step.challenge, value) : await verifyTotp(step.challenge, value);
      onSignedIn(session);
    } catch (err) {
      const { message, recovery } = describeProblem(err);
      if (recovery === "restart") {
        onRestart(message);
        return;
      }
      setError(message);
      setCode("");
      setBusy(false);
      inFlight.current = false;
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(code);
      }}
      className="space-y-6"
      noValidate
    >
      <header className="space-y-2">
        <h2 className="font-display text-title text-ink">
          {enrolling ? "Set up your authenticator" : "Enter your code"}
        </h2>
        <p className="text-body text-ink-muted">
          {enrolling
            ? "First sign-in. Link an authenticator app to this account. You will need it every time."
            : "Open your authenticator app and enter the 6-digit code for Twofold Admin."}
        </p>
      </header>

      {step.kind === "enrol" ? <EnrolCard secret={step.secret} uri={step.uri} /> : null}

      <FormError message={error} />
      <Field id="code" label={enrolling ? "Code from the app" : "6-digit code"} hint="It changes every 30 seconds.">
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          autoFocus={!enrolling}
          aria-describedby="code-hint"
          aria-invalid={error ? true : undefined}
          value={code}
          onChange={(e) => {
            const next = sanitizeCode(e.target.value);
            setCode(next);
            if (isCompleteCode(next)) void submit(next);
          }}
          className="text-center font-mono text-title tracking-[0.5em]"
        />
      </Field>
      <Button type="submit" busy={busy} disabled={!isCompleteCode(code)} className="w-full">
        {busy ? "Checking…" : enrolling ? "Finish setup" : "Sign in"}
      </Button>
      <button
        type="button"
        onClick={() => onRestart(null)}
        className="block w-full text-center text-caption font-semibold text-ink-muted underline-offset-4 hover:underline"
      >
        Use a different account
      </button>
    </form>
  );
}

function EnrolCard({ secret, uri }: { secret: string; uri: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  return (
    <ol className="space-y-4 rounded-lg border border-line bg-surface p-5">
      <li className="flex gap-4">
        <span className="font-mono text-caption text-copper-ink">01</span>
        <p className="text-caption text-ink">
          Install an authenticator app: Google Authenticator, Microsoft Authenticator, 1Password, or similar.
        </p>
      </li>
      <li className="flex gap-4">
        <span className="font-mono text-caption text-copper-ink">02</span>
        <div className="flex-1 space-y-3">
          <p className="text-caption text-ink">Scan this code with the app.</p>
          <div className="mx-auto w-48">
            <QrCode value={uri} label="QR code to add Twofold Admin to an authenticator app" />
          </div>
          <div className="space-y-1">
            <p className="text-caption text-ink-muted">No camera? Type this key instead:</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded-sm bg-paper px-2 py-1.5 font-mono text-caption text-ink">
                {groupSecret(secret)}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(secret).then(() => setCopied(true));
                }}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-ink/5"
                aria-label={copied ? "Key copied" : "Copy key"}
              >
                {copied ? <Check aria-hidden className="h-4 w-4 text-success" /> : <Copy aria-hidden className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </li>
      <li className="flex gap-4">
        <span className="font-mono text-caption text-copper-ink">03</span>
        <p className="text-caption text-ink">Enter the 6-digit code the app shows. This key is shown once.</p>
      </li>
    </ol>
  );
}
