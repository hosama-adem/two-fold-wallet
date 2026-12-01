"use client";

import Link from "next/link";

import { useAuth } from "@/components/auth/auth-provider";
import { FlowSkeleton, useSessionGate } from "@/components/money-status/auth-gate";
import { Button } from "@/components/ui/button";

export default function ProfilePage() {
  const { logout } = useAuth();
  const { ready, isAuthenticated } = useSessionGate();

  if (!ready) return <FlowSkeleton label="Loading profile" />;

  return (
    <section className="space-y-4" aria-labelledby="profile-title">
      <h1 id="profile-title" className="font-display text-title text-ink">
        Profile
      </h1>
      <p className="font-ethiopic text-body text-ink-muted">
        ሰላም — sessions and KYC deepen later. Auth is live today.
      </p>
      {isAuthenticated ? (
        <Button
          variant="outline"
          onClick={() => {
            void logout().then(() => {
              window.location.href = "/welcome";
            });
          }}
        >
          Log out
        </Button>
      ) : (
        <Link
          href="/login"
          className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Log in
        </Link>
      )}
    </section>
  );
}
