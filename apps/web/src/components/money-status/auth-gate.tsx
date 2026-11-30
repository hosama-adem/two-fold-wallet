"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { Skeleton } from "@/components/ui/skeleton";

export function useSessionGate() {
  const { isAuthenticated, refresh } = useAuth();
  const [ready, setReady] = useState(isAuthenticated);

  useEffect(() => {
    if (isAuthenticated) {
      setReady(true);
      return;
    }
    let cancel = false;
    void refresh().finally(() => {
      if (!cancel) setReady(true);
    });
    return () => {
      cancel = true;
    };
  }, [isAuthenticated, refresh]);

  return { ready, isAuthenticated };
}

export function FlowSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label={label}>
      <Skeleton className="h-1 w-full" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

export function SignInGate({ title, next }: { title: string; next: string }) {
  return (
    <section className="animate-fade-up space-y-3" aria-labelledby="flow-title">
      <h1 id="flow-title" className="font-display text-title text-ink">
        {title}
      </h1>
      <p className="text-body text-ink-muted">Sign in to continue with your available balance.</p>
      <Link
        href={`/login?next=${encodeURIComponent(next)}`}
        className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
      >
        Log in
      </Link>
    </section>
  );
}
