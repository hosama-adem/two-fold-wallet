"use client";

import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PayoutDestination } from "@/lib/cashout/api";
import { providerLabel } from "@/lib/topup/query";
import { cn } from "@/lib/utils";

type DestinationStepProps = {
  items: PayoutDestination[];
  loading: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
  onContinue: () => void;
  onCreate: (input: {
    provider: "telebirr" | "chapa" | "simulator";
    kind: "mobile_money" | "bank_account";
    label: string;
    identifier: string;
  }) => Promise<void>;
};

export function DestinationStep({
  items,
  loading,
  selectedId,
  onSelect,
  onContinue,
  onCreate,
}: DestinationStepProps) {
  const [adding, setAdding] = useState(items.length === 0);
  const [label, setLabel] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [provider, setProvider] = useState<"telebirr" | "chapa" | "simulator">("telebirr");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        provider,
        kind: "mobile_money",
        label: label.trim() || `My ${providerLabel(provider)}`,
        identifier: identifier.trim(),
      });
      setAdding(false);
      setLabel("");
      setIdentifier("");
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Could not save the destination.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="cashout-title">
      <div className="space-y-1">
        <h1 id="cashout-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Where should it go?
        </h1>
        <p className="text-body text-ink-muted">
          Pick a saved destination, or add one. The identifier is encrypted at rest.
        </p>
      </div>

      {loading ? (
        <p className="text-caption text-ink-muted">Loading destinations…</p>
      ) : items.length > 0 ? (
        <ul className="space-y-2">
          {items.map((item) => {
            const selected = selectedId === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-pressed={selected}
                  className={cn(
                    "flex w-full flex-col gap-0.5 rounded-xl border px-4 py-3 text-left",
                    selected ? "border-highland bg-highland/5" : "border-line bg-surface",
                  )}
                >
                  <span className="font-display text-headline text-ink">{item.label}</span>
                  <span className="text-caption text-ink-muted">
                    {providerLabel(item.provider)} · {item.identifier_masked}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-body text-ink-muted">No destinations yet. Add one to cash out.</p>
      )}

      {adding ? (
        <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => void submit(e)}>
          <div className="space-y-1.5">
            <Label htmlFor="dest-provider">Provider</Label>
            <select
              id="dest-provider"
              value={provider}
              onChange={(event) => setProvider(event.target.value as typeof provider)}
              className="flex h-11 w-full rounded-md border border-line bg-surface px-3 text-body text-ink"
            >
              <option value="telebirr">Telebirr</option>
              <option value="chapa">Chapa</option>
              <option value="simulator">Simulator</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dest-label">Label</Label>
            <Input
              id="dest-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="My Telebirr"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dest-id">Phone or account</Label>
            <Input
              id="dest-id"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder="+2519…"
              required
            />
          </div>
          {error ? <p className="text-caption text-danger">{error}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" className="flex-1" disabled={busy || !identifier.trim()}>
              {busy ? "Saving…" : "Save destination"}
            </Button>
            {items.length > 0 ? (
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <Button type="button" variant="outline" className="w-full" onClick={() => setAdding(true)}>
          Add destination
        </Button>
      )}

      <Button type="button" className="w-full" size="lg" disabled={!selectedId} onClick={onContinue}>
        Enter amount
      </Button>
    </section>
  );
}
