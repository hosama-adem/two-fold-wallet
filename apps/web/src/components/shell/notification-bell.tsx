"use client";

import { Bell } from "lucide-react";
import Link from "next/link";

import { useSessionGate } from "@/components/money-status/auth-gate";
import { useNotifications } from "@/hooks/use-notifications";

export function NotificationBell() {
  const { ready, isAuthenticated } = useSessionGate();
  const notes = useNotifications(ready && isAuthenticated);
  if (!ready || !isAuthenticated) return null;

  const unread = notes.data?.unread_count ?? 0;
  const label = unread > 0 ? `Notifications, ${unread} unread` : "Notifications";

  return (
    <Link
      href="/notifications"
      aria-label={label}
      className="relative inline-flex h-11 w-11 items-center justify-center rounded-md text-ink hover:bg-muted"
    >
      <Bell className="h-5 w-5" aria-hidden />
      {unread > 0 ? (
        <span className="notice-dot absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-highland px-1 font-mono text-[0.6875rem] font-semibold leading-none text-primary-foreground">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
