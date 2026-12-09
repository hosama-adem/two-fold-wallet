import type { Metadata } from "next";
import Link from "next/link";

import { isDemoMode, publishedDemoOTP } from "@/lib/demo";

export const metadata: Metadata = { title: "Welcome" };

export default function WelcomePage() {
  const otp = publishedDemoOTP();
  const demo = isDemoMode() && otp !== null;
  return (
    <section className="flex min-h-[70dvh] flex-col justify-center space-y-8" aria-labelledby="welcome-title">
      <div className="space-y-3">
        <p className="text-caption uppercase tracking-[0.16em] text-copper-ink">Ethiopia · sandbox</p>
        <h1 id="welcome-title" className="font-display text-display text-highland">
          Twofold
        </h1>
        <p className="max-w-[22rem] text-body text-ink-muted">
          Every birr, recorded twice. Sign up with your phone, verify once, set a PIN, then move money
          with a ledger underneath.
        </p>
      </div>
      {demo ? (
        <ol className="space-y-3 rounded-md border border-line bg-surface p-4">
          <li className="flex gap-3 text-body text-ink">
            <span className="font-mono text-caption text-copper-ink">01</span>
            <span>
              Create an account. The code is <span className="font-mono font-medium">{otp}</span>.
            </span>
          </li>
          <li className="flex gap-3 text-body text-ink">
            <span className="font-mono text-caption text-copper-ink">02</span>
            <span>Set a 4-digit PIN. A welcome balance lands when the phone is verified.</span>
          </li>
          <li className="flex gap-3 text-body text-ink">
            <span className="font-mono text-caption text-copper-ink">03</span>
            <span>
              Send a little to <span className="font-mono font-medium">@hana</span>, or pay Tomoca Coffee
              with code <span className="font-mono font-medium">T0M0CA11</span>.
            </span>
          </li>
        </ol>
      ) : null}
      <div className="flex flex-col gap-3">
        <Link
          href="/register"
          className="inline-flex h-12 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground"
        >
          Create account
        </Link>
        <Link
          href="/login"
          className="inline-flex h-12 items-center justify-center rounded-md border border-line bg-surface text-sm font-semibold text-ink"
        >
          I already have an account
        </Link>
      </div>
    </section>
  );
}
