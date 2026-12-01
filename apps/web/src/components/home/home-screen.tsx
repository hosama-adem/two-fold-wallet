"use client";

import Link from "next/link";

import { useSessionGate } from "@/components/money-status/auth-gate";
import { BalanceHero, BalanceHeroSkeleton } from "@/components/home/balance-hero";
import { LimitsBar, LimitsBarSkeleton } from "@/components/home/limits-bar";
import { QuickActions, QuickActionsSkeleton } from "@/components/home/quick-actions";
import { RecentActivity, RecentActivitySkeleton } from "@/components/home/recent-activity";
import { Button } from "@/components/ui/button";
import { useMe, useRecentTransactions, useWallets } from "@/hooks/use-home-data";
import { useRequests } from "@/hooks/use-requests";
import { pendingCount } from "@/lib/request/status";
import { ApiError } from "@/lib/api/problem";

function GuestHome() {
  return (
    <div className="space-y-8">
      <section className="animate-fade-up space-y-2" aria-labelledby="home-brand">
        <p className="text-caption uppercase tracking-[0.14em] text-ink-muted">Wallet</p>
        <h1 id="home-brand" className="font-display text-display text-highland">
          Twofold
        </h1>
        <p className="max-w-[22rem] text-body text-ink-muted">
          Every birr, recorded twice. Sign in to see your available balance and recent moves.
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
    </div>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.problem.detail || error.problem.title || error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Something went wrong loading your wallet.";
}

function HomeError({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-5"
      role="alert"
    >
      <p className="font-display text-headline text-danger">{title}</p>
      <p className="mt-1 text-body text-ink-muted">{detail}</p>
      <Button type="button" variant="outline" className="mt-4" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function HomeLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading home">
      <BalanceHeroSkeleton />
      <QuickActionsSkeleton />
      <RecentActivitySkeleton />
      <LimitsBarSkeleton />
    </div>
  );
}

function AuthenticatedHome() {
  const wallets = useWallets(true);
  const me = useMe(true);
  const txns = useRecentTransactions(true);
  const incoming = useRequests("incoming", true);
  const waiting = pendingCount(incoming.data?.items ?? []);

  const loading = wallets.isLoading || me.isLoading || txns.isLoading;
  const wallet = wallets.data?.wallets[0];
  const hardError = wallets.error ?? me.error ?? txns.error;

  if (loading && !wallets.data && !me.data && !txns.data) {
    return <HomeLoading />;
  }

  if (wallets.isError && !wallet) {
    return (
      <HomeError
        title="Couldn’t load balance"
        detail={errorMessage(wallets.error)}
        onRetry={() => {
          void wallets.refetch();
          void me.refetch();
          void txns.refetch();
        }}
      />
    );
  }

  if (!wallet) {
    return (
      <div className="space-y-6">
        <section className="rounded-xl border border-dashed border-line bg-surface px-4 py-8 text-center">
          <h1 className="font-display text-title text-ink">No wallet yet</h1>
          <p className="mt-2 text-body text-ink-muted">
            Your account is in, but there is no wallet to show. Pull to refresh after onboarding finishes.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-4"
            onClick={() => {
              void wallets.refetch();
            }}
          >
            Refresh
          </Button>
        </section>
        <QuickActions waiting={waiting} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <h1 className="sr-only">Home</h1>
      {hardError && wallet ? (
        <p className="text-caption text-warning" role="status">
          Some sections need a retry — use Try again below where shown.
        </p>
      ) : null}

      <BalanceHero wallet={wallet} />
      <QuickActions waiting={waiting} />

      {txns.isError ? (
        <HomeError
          title="Couldn’t load activity"
          detail={errorMessage(txns.error)}
          onRetry={() => {
            void txns.refetch();
          }}
        />
      ) : txns.isLoading && !txns.data ? (
        <RecentActivitySkeleton />
      ) : (
        <RecentActivity items={txns.data?.items ?? []} />
      )}

      {me.isError ? (
        <HomeError
          title="Couldn’t load limits"
          detail={errorMessage(me.error)}
          onRetry={() => {
            void me.refetch();
          }}
        />
      ) : me.isLoading && !me.data ? (
        <LimitsBarSkeleton />
      ) : me.data?.limits ? (
        <LimitsBar limits={me.data.limits} currency={wallet.currency} />
      ) : null}
    </div>
  );
}

export function HomeScreen() {
  const { ready, isAuthenticated } = useSessionGate();

  if (!ready) return <HomeLoading />;
  if (!isAuthenticated) return <GuestHome />;
  return <AuthenticatedHome />;
}
