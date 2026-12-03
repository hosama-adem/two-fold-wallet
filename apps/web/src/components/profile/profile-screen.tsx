"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import { FlowSkeleton, useSessionGate } from "@/components/money-status/auth-gate";
import { Button } from "@/components/ui/button";
import { useHideBalances } from "@/hooks/use-hide-balances";
import { useMe } from "@/hooks/use-home-data";
import { sessionKeys, useSessions } from "@/hooks/use-sessions";
import { ApiError } from "@/lib/api/problem";
import { tierName, tierSummary } from "@/lib/kyc/tiers";
import { deviceLabel } from "@/lib/profile/device";
import { revokeSession, type SessionView } from "@/lib/profile/api";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

export function ProfileScreen() {
  const { logout } = useAuth();
  const { ready, isAuthenticated } = useSessionGate();
  const me = useMe(ready && isAuthenticated);
  const sessions = useSessions(ready && isAuthenticated);
  const balances = useHideBalances();
  const queryClient = useQueryClient();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  if (!ready) return <FlowSkeleton label="Loading profile" />;

  if (!isAuthenticated) {
    return (
      <section className="space-y-4" aria-labelledby="profile-title">
        <h1 id="profile-title" className="font-display text-title text-ink">
          Profile
        </h1>
        <p className="text-body text-ink-muted">Sign in to see your name, PIN, and devices.</p>
        <Link
          href="/login?next=/profile"
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Log in
        </Link>
      </section>
    );
  }

  const profile = me.data;
  const ordered = [...(sessions.data ?? [])].sort((a, b) => Number(b.current) - Number(a.current));

  async function signOut(session: SessionView) {
    if (revoking) return;
    setRevoking(true);
    setSessionError(null);
    try {
      await revokeSession(session.id);
    } catch (err) {
      const missing = err instanceof ApiError && err.status === 404;
      if (!missing) {
        setSessionError("That device is still signed in.");
        setRevoking(false);
        return;
      }
    }
    if (session.current) {
      await logout();
      window.location.href = "/welcome";
      return;
    }
    setPendingId(null);
    setRevoking(false);
    await queryClient.invalidateQueries({ queryKey: sessionKeys.all });
  }

  return (
    <section className="space-y-8" aria-labelledby="profile-title">
      <div className="space-y-2">
        <h1 id="profile-title" className="font-display text-title text-ink">
          Profile
        </h1>
        <p className="font-ethiopic text-body text-ink-muted">ሰላም.</p>
      </div>

      {me.isLoading ? <p className="text-body text-ink-muted">Loading…</p> : null}
      {me.isError ? (
        <p role="alert" className="text-body text-ink">
          Could not load your profile.
        </p>
      ) : null}

      {profile ? (
        <div className="space-y-1">
          <p className="font-display text-display text-ink">{profile.display_name}</p>
          {profile.handle ? (
            <p className="font-mono text-body text-ink-muted">@{profile.handle}</p>
          ) : null}
          <p className="font-mono text-body text-ink">{profile.phone}</p>
          <p className="pt-3 text-body font-semibold text-ink">{tierName(profile.kyc_tier)}</p>
          <p className="text-body text-ink-muted">{tierSummary(profile.kyc_tier)}</p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-4 border-y border-line py-3">
        <div>
          <p id="hide-amounts" className="text-body text-ink">
            Hide amounts
          </p>
          <p id="hide-amounts-hint" className="text-caption text-ink-muted">
            The numbers stay on the account. They leave this screen.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-labelledby="hide-amounts"
          aria-describedby="hide-amounts-hint"
          aria-checked={balances.hidden}
          disabled={!balances.ready}
          onClick={() => balances.setHideBalances(!balances.hidden)}
          className={cn(
            "relative h-11 w-16 shrink-0 rounded-full transition-colors",
            balances.hidden ? "bg-highland" : "bg-line",
          )}
        >
          <span className="sr-only">{balances.hidden ? "Hidden" : "Shown"}</span>
          <span
            aria-hidden
            className={cn(
              "absolute top-1 h-9 w-9 rounded-full bg-surface shadow-sm transition-transform",
              balances.hidden ? "translate-x-6" : "translate-x-1",
            )}
          />
        </button>
      </div>

      <Link href="/profile/pin" className="inline-flex text-body font-semibold text-highland">
        Change PIN
      </Link>

      <Link href="/merchant" className="flex text-body font-semibold text-highland">
        My shop QR
      </Link>

      <div className="space-y-3">
        <h2 className="font-display text-headline text-ink">Devices</h2>
        {sessionError ? (
          <p role="alert" className="text-body text-danger">
            {sessionError}
          </p>
        ) : null}
        {sessions.isLoading ? <p className="text-body text-ink-muted">Loading devices…</p> : null}
        {sessions.isError ? (
          <div className="space-y-3">
            <p role="alert" className="text-body text-ink">
              Could not load devices.
            </p>
            <Button variant="outline" onClick={() => void sessions.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        {ordered.length > 0 ? (
          <ul className="border-t border-line">
            {ordered.map((session) => {
              const label = deviceLabel(session.user_agent);
              const pending = pendingId === session.id;
              const when = formatRelativeTime(session.created_at);
              return (
                <li key={session.id} className="space-y-2 border-b border-line py-4">
                  <p className="text-body font-semibold text-ink">{label}</p>
                  <p className="text-caption text-ink-muted">
                    {session.current ? "This device" : when ? `Signed in ${when}` : "Signed in"}
                  </p>
                  {session.ip ? <p className="font-mono text-caption text-ink-muted">{session.ip}</p> : null}
                  {pending ? (
                    <p className="text-body text-ink-muted">{label} will have to sign in again.</p>
                  ) : null}
                  <div className="flex flex-wrap gap-3">
                    {pending ? (
                      <>
                        <Button disabled={revoking} onClick={() => void signOut(session)}>
                          Yes, sign it out
                        </Button>
                        <Button variant="outline" disabled={revoking} onClick={() => setPendingId(null)}>
                          Keep it
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant={session.current ? "outline" : "secondary"}
                        disabled={revoking}
                        onClick={() => {
                          if (session.current) {
                            void signOut(session);
                            return;
                          }
                          setPendingId(session.id);
                        }}
                      >
                        {session.current ? "Sign out" : "Sign out that device"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        {sessions.data && ordered.length === 0 ? (
          <Button
            variant="outline"
            onClick={() => {
              void logout().then(() => {
                window.location.href = "/welcome";
              });
            }}
          >
            Sign out
          </Button>
        ) : null}
      </div>
    </section>
  );
}
