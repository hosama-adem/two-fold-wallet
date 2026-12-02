"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { FlowSkeleton, SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { Button } from "@/components/ui/button";
import { useMarkNotificationRead, useNotifications } from "@/hooks/use-notifications";
import { formatRelativeTime } from "@/lib/relative-time";
import { notificationHref } from "@/lib/notifications/href";
import type { Notice } from "@/lib/notifications/api";

export function NotificationsScreen() {
  const { ready, isAuthenticated } = useSessionGate();
  const notes = useNotifications(ready && isAuthenticated);
  const mark = useMarkNotificationRead();
  const router = useRouter();
  const opening = useRef<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!ready) return <FlowSkeleton label="Loading notifications" />;
  if (!isAuthenticated) {
    return <SignInGate title="Notifications" next="/notifications" />;
  }

  async function openNotice(item: Notice, href: string | null) {
    if (opening.current) return;
    if (!item.read_at) {
      opening.current = item.id;
      setProblem(null);
      try {
        await mark.mutateAsync(item.id);
      } catch {
        opening.current = null;
        setProblem("Could not mark that as read. It is still unread.");
        return;
      }
    }
    if (href) router.push(href);
    else opening.current = null;
  }

  return (
    <section className="space-y-6" aria-labelledby="notices-title">
      <div className="space-y-2">
        <h1 id="notices-title" className="font-display text-title text-ink">
          Notifications
        </h1>
        <p className="text-body text-ink-muted">What happened on your account.</p>
      </div>

      {problem ? (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      ) : null}

      {notes.isLoading ? <p className="text-body text-ink-muted">Loading…</p> : null}

      {notes.isError ? (
        <div className="space-y-3">
          <p role="alert" className="text-body text-ink">
            Could not load notifications.
          </p>
          <Button variant="outline" onClick={() => void notes.refetch()}>
            Try again
          </Button>
        </div>
      ) : null}

      {notes.data && notes.data.items.length === 0 ? (
        <p className="text-body text-ink-muted">Nothing new.</p>
      ) : null}

      {notes.data && notes.data.items.length > 0 ? (
        <ul className="border-t border-line">
          {notes.data.items.map((item) => {
            const href = notificationHref(item.data);
            const unread = !item.read_at;
            const rowClass = "block w-full border-b border-line py-4 text-left";
            const body = (
              <>
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-display text-headline text-ink">{item.title}</span>
                  <span className="shrink-0 font-mono text-caption text-ink-muted">
                    {formatRelativeTime(item.created_at)}
                  </span>
                </span>
                <span className="mt-1 block text-body text-ink-muted">{item.body}</span>
                {unread ? (
                  <span className="mt-2 inline-block text-caption font-semibold text-copper-ink">New</span>
                ) : null}
              </>
            );

            return (
              <li key={item.id}>
                {href ? (
                  <Link
                    href={href}
                    className={rowClass}
                    onClick={(event) => {
                      if (!item.read_at) {
                        event.preventDefault();
                        void openNotice(item, href);
                      }
                    }}
                  >
                    {body}
                  </Link>
                ) : (
                  <button type="button" className={rowClass} onClick={() => void openNotice(item, null)}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
