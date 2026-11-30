"use client";

import { FormEvent } from "react";

import type { components } from "@/api/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ProblemView } from "@/lib/send/problems";
import { cn } from "@/lib/utils";

export type SendRecipient = components["schemas"]["Recipient"];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const letters = parts.map((part) => part[0]?.toUpperCase() ?? "").join("");
  return letters || "?";
}

export function RecipientSlip({
  recipient,
  className,
}: {
  recipient: SendRecipient;
  className?: string;
}) {
  return (
    <article className={cn("overflow-hidden rounded-xl border border-line bg-surface", className)}>
      <div className="h-1 bg-copper" aria-hidden />
      <div className="flex items-center gap-3 px-4 py-4">
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-highland font-semibold text-primary-foreground"
          aria-hidden
        >
          {initials(recipient.display_name)}
        </span>
        <div className="min-w-0">
          <h2 className="truncate font-display text-headline text-ink">{recipient.display_name}</h2>
          {recipient.handle ? <p className="text-caption text-ink-muted">@{recipient.handle}</p> : null}
          <p className="font-mono text-caption tracking-wide text-ink">{recipient.phone_masked}</p>
        </div>
      </div>
    </article>
  );
}

type RecipientStepProps = {
  query: string;
  onQueryChange: (value: string) => void;
  onSearch: (value: string) => void;
  recipient: SendRecipient | null;
  searching: boolean;
  confirmed: boolean;
  problem: ProblemView | null;
  onContinue: () => void;
};

export function RecipientStep({
  query,
  onQueryChange,
  onSearch,
  recipient,
  searching,
  confirmed,
  problem,
  onContinue,
}: RecipientStepProps) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onSearch(query);
  }

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="send-title">
      <div className="space-y-1">
        <h1 id="send-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Who are you paying?
        </h1>
        <p className="text-body text-ink-muted">
          Phone or @handle. We show a masked number so you can confirm it is them.
        </p>
      </div>

      <form className="space-y-3" onSubmit={submit}>
        <div className="space-y-1.5">
          <Label htmlFor="recipient">Phone or @handle</Label>
          <Input
            id="recipient"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            placeholder="+2519… or @selam"
            aria-describedby="recipient-hint"
            aria-invalid={problem ? true : undefined}
          />
          <p id="recipient-hint" className="text-caption text-ink-muted">
            Ethiopian mobile, or a handle of 3–20 letters.
          </p>
        </div>
        <Button type="submit" variant="outline" className="w-full" disabled={searching || query.trim().length < 3}>
          {searching ? "Looking up…" : "Find"}
        </Button>
      </form>

      {problem ? (
        <div className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-4" role="alert">
          <p className="font-display text-headline text-danger">{problem.title}</p>
          <p className="mt-1 text-body text-ink-muted">{problem.body}</p>
        </div>
      ) : null}

      {confirmed && recipient ? (
        <div className="space-y-4">
          <RecipientSlip recipient={recipient} />
          <p className="text-caption text-ink-muted">
            Masked on purpose. If this is not who you mean, search again.
          </p>
          <Button type="button" className="w-full" size="lg" onClick={onContinue}>
            Enter amount
          </Button>
        </div>
      ) : null}
    </section>
  );
}
