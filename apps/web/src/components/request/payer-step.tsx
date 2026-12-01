"use client";

import { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RecipientSlip, type SendRecipient } from "@/components/send/recipient-step";
import type { ProblemView } from "@/lib/send/problems";

type PayerStepProps = {
  query: string;
  onQueryChange: (value: string) => void;
  onSearch: (value: string) => void;
  recipient: SendRecipient | null;
  searching: boolean;
  confirmed: boolean;
  problem: ProblemView | null;
  onContinue: () => void;
};

export function PayerStep({
  query,
  onQueryChange,
  onSearch,
  recipient,
  searching,
  confirmed,
  problem,
  onContinue,
}: PayerStepProps) {
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    onSearch(query);
  }

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="request-title">
      <div className="space-y-2">
        <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Who should pay you?
        </h1>
        <p className="text-body text-ink-muted">
          Phone or @handle. Asking does not move money.
        </p>
      </div>

      <form className="space-y-3" onSubmit={onSubmit}>
        <div className="space-y-2">
          <Label htmlFor="request-payer">Phone or @handle</Label>
          <Input
            id="request-payer"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="+2519… or @handle"
            aria-describedby="request-payer-help"
          />
          <p id="request-payer-help" className="text-caption text-ink-muted">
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
