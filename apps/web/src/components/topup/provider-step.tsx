"use client";

import { TOPUP_PROVIDERS, providerLabel, type TopUpProvider } from "@/lib/topup/query";
import { cn } from "@/lib/utils";

const DESCRIPTIONS: Record<TopUpProvider, string> = {
  telebirr: "Simulated Telebirr collection.",
  chapa: "Simulated Chapa collection.",
  simulator: "Generic demo rail with the same webhook rules.",
};

type ProviderStepProps = {
  value: TopUpProvider | "";
  onSelect: (provider: TopUpProvider) => void;
  onContinue: () => void;
};

export function ProviderStep({ value, onSelect, onContinue }: ProviderStepProps) {
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="topup-title">
      <div className="space-y-1">
        <h1 id="topup-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
          Choose a provider
        </h1>
        <p className="text-body text-ink-muted">
          Money arrives only after the rail confirms. Nothing is credited on this screen.
        </p>
      </div>

      <ul className="space-y-2">
        {TOPUP_PROVIDERS.map((provider) => {
          const selected = value === provider;
          return (
            <li key={provider}>
              <button
                type="button"
                onClick={() => onSelect(provider)}
                aria-pressed={selected}
                className={cn(
                  "flex w-full items-start justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors",
                  selected
                    ? "border-highland bg-highland/5"
                    : "border-line bg-surface hover:bg-muted/60",
                )}
              >
                <span>
                  <span className="block font-display text-headline text-ink">
                    {providerLabel(provider)}
                  </span>
                  <span className="mt-0.5 block text-caption text-ink-muted">
                    {DESCRIPTIONS[provider]}
                  </span>
                </span>
                <span
                  className={cn(
                    "mt-1 h-4 w-4 shrink-0 rounded-full border",
                    selected ? "border-highland bg-highland" : "border-line",
                  )}
                  aria-hidden
                />
              </button>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        disabled={!value}
        onClick={onContinue}
        className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
      >
        Enter amount
      </button>
    </section>
  );
}
