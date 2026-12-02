"use client";

import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  QrCode,
  WalletCards,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

type Action =
  | {
      id: string;
      label: string;
      icon: LucideIcon;
      href: string;
      soon?: false;
    }
  | {
      id: string;
      label: string;
      icon: LucideIcon;
      soon: true;
    };

const ACTIONS: Action[] = [
  { id: "send", label: "Send", icon: ArrowUpRight, href: "/send" },
  { id: "request", label: "Request", icon: ArrowDownLeft, href: "/request" },
  { id: "topup", label: "Top up", icon: WalletCards, href: "/top-up" },
  { id: "cashout", label: "Cash out", icon: Banknote, href: "/cash-out" },
  { id: "scan", label: "Scan", icon: QrCode, href: "/scan" },
];

export function QuickActions({ className, waiting = 0 }: { className?: string; waiting?: number }) {
  return (
    <section className={cn("animate-fade-up space-y-3", className)} aria-labelledby="quick-actions-heading">
      <h2 id="quick-actions-heading" className="font-display text-headline text-ink">
        Quick actions
      </h2>
      <ul className="grid grid-cols-5 gap-2">
        {ACTIONS.map((action) => {
          const Icon = action.icon;
          const tileClass = cn(
            "flex w-full flex-col items-center gap-2 rounded-lg px-1 py-3 text-center transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            action.soon
              ? "cursor-default text-ink-muted"
              : "text-ink hover:bg-muted/80",
          );

          return (
            <li key={action.id}>
              {action.soon ? (
                <button
                  type="button"
                  className={tileClass}
                  aria-label={`${action.label}, coming soon`}
                  title="Coming soon"
                  disabled
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-highland">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="text-caption font-semibold leading-tight">{action.label}</span>
                </button>
              ) : (
                <Link href={action.href} className={tileClass} aria-label={action.label}>
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-highland shadow-sm">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="text-caption font-semibold leading-tight">{action.label}</span>
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {waiting > 0 ? (
        <Link href="/requests" className="text-caption font-semibold text-highland">
          {waiting === 1 ? "1 request waiting" : `${waiting} requests waiting`}
        </Link>
      ) : null}
    </section>
  );
}

export function QuickActionsSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-3", className)} aria-busy="true" aria-label="Loading quick actions">
      <Skeleton className="h-5 w-32" />
      <div className="grid grid-cols-5 gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex flex-col items-center gap-2 py-3">
            <Skeleton className="h-11 w-11 rounded-full" />
            <Skeleton className="h-3 w-10" />
          </div>
        ))}
      </div>
    </div>
  );
}
