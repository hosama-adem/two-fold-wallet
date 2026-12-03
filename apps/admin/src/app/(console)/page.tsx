"use client";

import { Check } from "lucide-react";

import { useStaff } from "@/components/shell/use-staff";
import { PERMISSION_LABEL, ROLE_LABEL, ROLE_SUMMARY } from "@/lib/roles";

export default function OverviewPage() {
  const { data: staff } = useStaff();
  if (!staff) return null;
  const firstName = staff.display_name.split(/\s+/)[0] ?? staff.display_name;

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
