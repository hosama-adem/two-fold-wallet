"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck,
  BookOpen,
  FileBarChart,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  ShieldAlert,
  Stamp,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useStaff } from "@/components/shell/use-staff";
import { Button } from "@/components/ui";
import { logout } from "@/lib/api";
import { isActive, navFor, type NavIcon } from "@/lib/nav";
import { ApiError } from "@/lib/problem";
import { ROLE_LABEL, type StaffProfile } from "@/lib/roles";
import { cn } from "@/lib/utils";

const ICONS: Record<NavIcon, LucideIcon> = {
  overview: LayoutDashboard,
  users: Users,
  kyc: BadgeCheck,
  ledger: BookOpen,
  reports: FileBarChart,
  adjustments: Stamp,
  staff: UserCog,
  audit: ScrollText,
  risk: ShieldAlert,
};

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: staff, error, refetch } = useStaff();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const signedOut = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [signedOut, router]);

  if (error && !signedOut) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-6">
        <div className="max-w-sm space-y-4 text-center">
          <p className="text-body text-ink">The console could not load your account.</p>
          <Button onClick={() => void refetch()}>Try again</Button>
        </div>
      </div>
    );
  }

  if (!staff) {
    return (
      <div className="flex min-h-dvh items-center justify-center" role="status" aria-live="polite">
        <span className="font-mono text-caption uppercase tracking-[0.2em] text-ink-muted">Opening the console…</span>
      </div>
    );
  }

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between bg-rail px-4 text-rail-ink lg:hidden">
        <Brand />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="console-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          className="inline-flex h-10 w-10 items-center justify-center rounded-sm hover:bg-white/10"
        >
          {open ? <X aria-hidden className="h-5 w-5" /> : <Menu aria-hidden className="h-5 w-5" />}
        </button>
      </header>

      <aside
        id="console-nav"
        className={cn(
          "fixed inset-x-0 bottom-0 top-14 z-20 flex-col bg-rail text-rail-ink lg:sticky lg:top-0 lg:flex lg:h-dvh",
          open ? "flex" : "hidden",
        )}
      >
        <div className="hidden h-16 items-center px-5 lg:flex">
          <Brand />
        </div>
        <Sidebar staff={staff} pathname={pathname} />
      </aside>

      <main className="px-5 py-8 sm:px-8 lg:px-12 lg:py-12">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>
    </div>
  );
}

function Brand() {
  return (
    <span className="flex items-center gap-2">
      <span className="font-display text-headline text-rail-ink">Twofold</span>
      <span className="rounded-sm border border-copper/50 px-1.5 py-0.5 font-mono text-[0.6875rem] uppercase tracking-[0.18em] text-copper">
        Console
      </span>
    </span>
  );
}

function Sidebar({ staff, pathname }: { staff: StaffProfile; pathname: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [leaving, setLeaving] = useState(false);
  const items = navFor(staff.permissions);

  async function signOut() {
    setLeaving(true);
    try {
      await logout();
    } finally {
      queryClient.clear();
      router.replace("/login");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav aria-label="Console" className="flex-1 overflow-y-auto px-3 py-4">
        <ul className="space-y-1">
          {items.map((item) => {
            const Icon = ICONS[item.icon];
            if (item.status === "soon") {
              return (
                <li key={item.href}>
                  <span
                    aria-disabled="true"
                    className="flex h-10 items-center gap-3 rounded-sm px-3 text-caption text-rail-muted"
                  >
                    <Icon aria-hidden className="h-4 w-4" />
                    <span className="flex-1">{item.label}</span>
                    <span className="font-mono text-[0.6875rem] uppercase tracking-wider text-rail-muted">Soon</span>
                  </span>
                </li>
              );
            }
            const active = isActive(item, pathname);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex h-10 items-center gap-3 rounded-sm px-3 text-caption font-semibold transition-colors",
                    active ? "bg-white/10 text-rail-ink" : "text-rail-ink/85 hover:bg-white/5 hover:text-rail-ink",
                  )}
                >
                  {active ? (
                    <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-copper" />
                  ) : null}
                  <Icon aria-hidden className="h-4 w-4" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-rail-line px-4 py-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex h-9 w-9 items-center justify-center rounded-full bg-copper/20 font-semibold text-copper"
          >
            {initials(staff.display_name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-caption font-semibold text-rail-ink">{staff.display_name}</p>
            <p className="truncate text-[0.75rem] text-rail-muted">
              {ROLE_LABEL[staff.role]} · {staff.email}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          disabled={leaving}
          className="mt-3 flex h-10 w-full items-center gap-3 rounded-sm px-3 text-caption font-semibold text-rail-ink/85 hover:bg-white/5 hover:text-rail-ink disabled:opacity-60"
        >
          <LogOut aria-hidden className="h-4 w-4" />
          {leaving ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}
