import Link from "next/link";

import { formatMoney } from "@/lib/money";

export default function HomePage() {
  const sampleBalance = formatMoney(10200, "ETB");

  return (
    <div className="space-y-8">
      <section className="animate-fade-up space-y-2" aria-labelledby="home-brand">
        <p className="text-caption uppercase tracking-[0.14em] text-ink-muted">Wallet</p>
        <h1 id="home-brand" className="font-display text-display text-highland">
          Twofold
        </h1>
        <p className="max-w-[22rem] text-body text-ink-muted">
          Every birr, recorded twice. Your ledger balance always rebuilds from postings.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/welcome"
            className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
          >
            Get started
          </Link>
          <Link
            href="/login"
            className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink"
          >
            Log in
          </Link>
        </div>
      </section>

      <section
        className="animate-fade-up space-y-3 rounded-lg border border-line bg-surface p-5"
        aria-labelledby="balance-heading"
        style={{ animationDelay: "60ms" }}
      >
        <h2 id="balance-heading" className="text-caption text-ink-muted">
          Available
        </h2>
        <p className="font-mono text-amount-lg tracking-tight text-ink" aria-live="polite">
          {sampleBalance}
        </p>
        <p className="text-caption text-ink-muted">
          Placeholder until Day 31 wires live balances from `/v1/wallets`.
        </p>
      </section>
    </div>
  );
}
