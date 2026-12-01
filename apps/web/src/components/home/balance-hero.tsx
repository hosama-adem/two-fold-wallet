"use client";

import { Eye, EyeOff } from "lucide-react";

import { MoneyText } from "@/components/money/money-text";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useHideBalances } from "@/hooks/use-hide-balances";
import type { components } from "@/api/schema";
import { cn } from "@/lib/utils";

type WalletBalance = components["schemas"]["WalletBalance"];

type BalanceHeroProps = {
  wallet: WalletBalance;
  className?: string;
};

export function BalanceHero({ wallet, className }: BalanceHeroProps) {
  const { hidden, toggle } = useHideBalances();
  const currency = wallet.currency;
  const hasHolds = wallet.held_minor > 0;
  const ledgerDiffers = wallet.ledger_balance_minor !== wallet.available_balance_minor;

  const subtitle = (() => {
    if (!hasHolds && !ledgerDiffers) {
      return "Ledger balance matches · no holds";
    }
    const bits: string[] = [];
    if (ledgerDiffers) {
      bits.push("Ledger differs from available");
    }
    if (hasHolds) {
      bits.push("funds on hold");
    }
    return bits.join(" · ");
  })();

  return (
    <section
      className={cn(
        "animate-fade-up relative overflow-hidden rounded-xl border border-line/60 bg-highland p-5 text-primary-foreground shadow-sm",
        "bg-gradient-to-br from-highland via-highland to-highland-deep",
        className,
      )}
      aria-labelledby="balance-heading"
    >
      <div
        className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-copper/20 blur-2xl"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute -bottom-12 left-8 h-28 w-28 rounded-full bg-white/10 blur-2xl"
        aria-hidden
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="balance-heading" className="text-caption uppercase tracking-[0.12em] text-white">
            Available balance
          </h2>
          <MoneyText
            minor={wallet.available_balance_minor}
            currency={currency}
            hidden={hidden}
            live
            className="block text-amount-lg text-white"
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggle}
          className="shrink-0 text-white/90 hover:bg-white/10 hover:text-white"
          aria-pressed={hidden}
          aria-label={hidden ? "Show balances" : "Hide balances"}
        >
          {hidden ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
        </Button>
      </div>

      <p className="relative mt-3 text-caption text-white/90">{subtitle}</p>

      {(ledgerDiffers || hasHolds) && (
        <dl className="relative mt-4 grid grid-cols-2 gap-3 border-t border-white/15 pt-4">
          <div>
            <dt className="text-caption text-white/90">Ledger</dt>
            <dd>
              <MoneyText
                minor={wallet.ledger_balance_minor}
                currency={currency}
                hidden={hidden}
                className="text-amount text-white"
              />
            </dd>
          </div>
          <div>
            <dt className="text-caption text-white/90">Holds</dt>
            <dd>
              <MoneyText
                minor={wallet.held_minor}
                currency={currency}
                hidden={hidden}
                className="text-amount text-white"
              />
            </dd>
          </div>
        </dl>
      )}

      {wallet.status !== "active" && (
        <p className="relative mt-3 rounded-md bg-black/20 px-3 py-2 text-caption text-white/90" role="status">
          Wallet {wallet.status}
          {wallet.frozen_reason ? ` — ${wallet.frozen_reason}` : ""}
        </p>
      )}
    </section>
  );
}

export function BalanceHeroSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-line bg-surface p-5",
        className,
      )}
      aria-busy="true"
      aria-label="Loading balance"
    >
      <Skeleton className="h-3 w-28" />
      <Skeleton className="mt-3 h-9 w-48" />
      <Skeleton className="mt-3 h-3 w-52" />
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}
