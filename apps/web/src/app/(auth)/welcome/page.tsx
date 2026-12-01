import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Welcome" };

export default function WelcomePage() {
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
