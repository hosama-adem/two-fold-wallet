"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, BookOpen, Check, Scale, Search, Stamp } from "lucide-react";
import Link from "next/link";

import { useStaff } from "@/components/shell/use-staff";
import { listAdjustments, listKyc } from "@/lib/api";
import { PERMISSION_LABEL, ROLE_LABEL, ROLE_SUMMARY } from "@/lib/roles";

export default function OverviewPage() {
  const { data: staff } = useStaff();
  const canReview = staff?.permissions.includes("kyc.review") ?? false;
  const canSearch = staff?.permissions.includes("users.read") ?? false;
  const canLedger = staff?.permissions.includes("ledger.read") ?? false;
  const canReports = staff?.permissions.includes("reports.read") ?? false;
  const canAdjust =
    (staff?.permissions.includes("adjustments.draft") || staff?.permissions.includes("adjustments.approve")) ?? false;
  const waiting = useQuery({ queryKey: ["kyc", "waiting"], queryFn: () => listKyc("waiting"), enabled: canReview });
  const drafts = useQuery({
    queryKey: ["adjustments", "pending"],
    queryFn: () => listAdjustments("pending"),
    enabled: canAdjust,
  });
  if (!staff) return null;
  const firstName = staff.display_name.split(/\s+/)[0] ?? staff.display_name;
  const count = waiting.data?.length;
  const draftCount = drafts.data?.length;

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <p className="font-mono text-caption uppercase tracking-[0.2em] text-ink-muted">Overview</p>
        <h1 className="font-display text-display text-ink">Selam, {firstName}.</h1>
        <p className="max-w-2xl text-body text-ink-muted">
          You are signed in as <span className="font-semibold text-ink">{ROLE_LABEL[staff.role]}</span>. The menu
          shows only what this role can do.
        </p>
      </header>

      {canLedger || canReports ? (
        <section aria-label="The books" className="grid gap-4 sm:grid-cols-2">
          {canLedger ? (
            <ShortcutCard
              href="/transactions"
              icon={<BookOpen aria-hidden className="h-5 w-5" />}
              title="Open a payment"
              body="Reference, person, status, or day. See both sides of its journal."
            />
          ) : null}
          {canReports ? (
            <ShortcutCard
              href="/integrity"
              icon={<Scale aria-hidden className="h-5 w-5" />}
              title="Do the books balance?"
              body="Latest drift and settlement reports. Run a check now."
            />
          ) : null}
          {canAdjust ? (
            <ShortcutCard
              href="/adjustments"
              icon={<Stamp aria-hidden className="h-5 w-5" />}
              title={
                draftCount === 1
                  ? "1 adjustment is waiting"
                  : draftCount
                    ? `${draftCount} adjustments are waiting`
                    : "Adjustments"
              }
              body="A draft does not move money. Someone other than its author posts the journal."
            />
          ) : null}
        </section>
      ) : null}

      {canSearch || canReview ? (
        <section aria-label="Start here" className="grid gap-4 sm:grid-cols-2">
          {canReview ? (
            <Link
              href="/kyc"
              className="group flex items-center gap-4 rounded-lg border border-copper/40 bg-copper/5 p-5 transition-colors hover:border-copper"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-copper/15 font-display text-title text-copper-ink">
                {count ?? "–"}
              </span>
              <span className="flex-1">
                <span className="block text-headline text-ink">
                  {count === 1 ? "1 person is" : `${count ?? "Some people"} are`} waiting for KYC
                </span>
                <span className="text-caption text-ink-muted">Oldest first. Each decision needs a reason.</span>
              </span>
              <BadgeCheck aria-hidden className="h-5 w-5 text-copper-ink" />
            </Link>
          ) : null}
          {canSearch ? (
            <Link
              href="/customers"
              className="group flex items-center gap-4 rounded-lg border border-line bg-surface p-5 transition-colors hover:border-highland/50"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-highland/10 text-highland">
                <Search aria-hidden className="h-5 w-5" />
              </span>
              <span className="flex-1">
                <span className="block text-headline text-ink">Find a customer</span>
                <span className="text-caption text-ink-muted">Name, @handle, phone, or ID.</span>
              </span>
              <ArrowRight aria-hidden className="h-5 w-5 text-ink-muted transition-transform group-hover:translate-x-0.5" />
            </Link>
          ) : null}
        </section>
      ) : null}

      <section className="grid gap-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="rounded-lg border border-line bg-surface p-6">
          <h2 className="text-headline text-ink">What your role can do</h2>
          <p className="mt-1 text-caption text-ink-muted">{ROLE_SUMMARY[staff.role]}</p>
          <ul className="mt-5 space-y-3">
            {staff.permissions.map((p) => (
              <li key={p} className="flex items-start gap-3 text-body text-ink">
                <span className="mt-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-success/10">
                  <Check aria-hidden className="h-3.5 w-3.5 text-success" />
                </span>
                <span>
                  {PERMISSION_LABEL[p]}
                  <span className="ml-2 font-mono text-caption text-ink-muted">{p}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-5">
          <div className="rounded-lg border border-line bg-surface p-6">
            <h2 className="text-headline text-ink">This session</h2>
            <dl className="mt-4 space-y-3 text-caption">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-muted">Signed in as</dt>
                <dd className="truncate font-semibold text-ink">{staff.email}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-muted">Second factor</dt>
                <dd className="font-semibold text-success">Authenticator app</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-muted">Lasts</dt>
                <dd className="font-semibold text-ink">30 minutes, then sign in again</dd>
              </div>
            </dl>
          </div>
          <div className="rounded-lg border border-copper/40 bg-copper/5 p-6">
            <h2 className="text-headline text-copper-ink">Everything is on the record</h2>
            <p className="mt-2 text-caption text-ink">
              Sign-ins, failed codes, and every action you take are written to the audit trail under your name.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

function ShortcutCard({ href, icon, title, body }: { href: string; icon: React.ReactNode; title: string; body: string }) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-4 rounded-lg border border-line bg-surface p-5 transition-colors hover:border-highland/50"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-highland/10 text-highland">{icon}</span>
      <span className="flex-1">
        <span className="block text-headline text-ink">{title}</span>
        <span className="text-caption text-ink-muted">{body}</span>
      </span>
      <ArrowRight aria-hidden className="h-5 w-5 text-ink-muted transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
