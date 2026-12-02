"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { QrCode } from "@/components/merchant/qr-code";
import { MoneyText } from "@/components/money/money-text";
import { SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-home-data";
import { ApiError } from "@/lib/api/problem";
import {
  MERCHANT_CATEGORIES,
  createMerchant,
  getMerchantQR,
  type MerchantCategory,
} from "@/lib/merchant/api";
import { appendAmountDigit, minorFromDigits } from "@/lib/send/amount";

const MERCHANT_TIER = 2;

export const merchantKeys = {
  qr: (amountMinor: number) => ["merchant", "qr", amountMinor] as const,
  all: ["merchant"] as const,
};

export function ShopScreen() {
  const { ready, isAuthenticated } = useSessionGate();
  const enabled = ready && isAuthenticated;
  const me = useMe(enabled);
  const [fixedMinor, setFixedMinor] = useState(0);

  const qr = useQuery({
    queryKey: merchantKeys.qr(fixedMinor),
    enabled,
    retry: (count, err) => !(err instanceof ApiError && err.code === "merchant_not_found") && count < 2,
    queryFn: () => getMerchantQR(fixedMinor || undefined),
  });

  if (!ready || (enabled && qr.isLoading)) return <ShopScreenSkeleton />;
  if (!isAuthenticated) return <SignInGate title="My shop" next="/merchant" />;

  const noShop = qr.error instanceof ApiError && qr.error.code === "merchant_not_found";
  if (noShop) {
    const tier = me.data?.kyc_tier ?? 0;
    return tier >= MERCHANT_TIER ? <BecomeMerchant /> : <NeedsTierTwo loading={me.isLoading} />;
  }

  if (qr.isError || !qr.data) {
    return (
      <section className="space-y-3" role="alert">
        <h1 className="font-display text-title text-ink">Couldn&apos;t load your QR</h1>
        <p className="text-body text-ink-muted">Twofold did not answer. Try again in a moment.</p>
        <Button type="button" variant="outline" onClick={() => void qr.refetch()}>
          Try again
        </Button>
      </section>
    );
  }

  const { merchant, payload, amount_minor: amount } = qr.data;
  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="shop-title">
      <div className="space-y-1">
        <p className="text-caption font-semibold uppercase tracking-[0.14em] text-highland">My shop</p>
        <h1 id="shop-title" className="font-display text-title text-ink">
          {merchant.display_name}
        </h1>
        <p className="text-body text-ink-muted">
          Customers scan this, or type the code under it, and pay with their PIN. The 1% fee comes out of each sale.
        </p>
      </div>

      <div className="mx-auto max-w-xs space-y-3 rounded-2xl border border-line bg-surface p-4">
        <QrCode
          value={payload}
          label={amount ? `QR code to pay ${merchant.display_name} a fixed amount` : `QR code to pay ${merchant.display_name}`}
        />
        <p className="text-center font-mono text-headline tracking-[0.2em] text-ink" aria-label={`Shop code ${merchant.code}`}>
          {merchant.code}
        </p>
        {amount ? (
          <div className="text-center">
            <MoneyText minor={amount} currency={qr.data.currency} className="text-amount text-highland" />
            <p className="text-caption text-ink-muted">Signed for this amount only.</p>
          </div>
        ) : (
          <p className="text-center text-caption text-ink-muted">Customer types the amount.</p>
        )}
      </div>

      {amount ? (
        <Button type="button" variant="outline" className="w-full" onClick={() => setFixedMinor(0)}>
          Back to the open shop code
        </Button>
      ) : (
        <FixedAmountForm onSet={setFixedMinor} />
      )}
    </section>
  );
}

function FixedAmountForm({ onSet }: { onSet: (minor: number) => void }) {
  const [digits, setDigits] = useState("");
  const minor = minorFromDigits(digits);
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (minor > 0) onSet(minor);
      }}
    >
      <Label htmlFor="fixed-amount">One sale, fixed amount (optional)</Label>
      <div className="flex gap-2">
        <Input
          id="fixed-amount"
          inputMode="numeric"
          placeholder="0.00"
          value={minor ? (minor / 100).toFixed(2) : ""}
          onChange={(event) => {
            const raw = event.target.value.replace(/\D/g, "");
            let next = "";
            for (const ch of raw) next = appendAmountDigit(next, ch);
            setDigits(next);
          }}
          className="font-mono"
        />
        <Button type="submit" disabled={minor <= 0}>
          Make code
        </Button>
      </div>
    </form>
  );
}

function BecomeMerchant() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<MerchantCategory>("food_drink");
  const create = useMutation({
    mutationFn: () => createMerchant({ displayName: name.trim(), category }),
    onSuccess: () => qc.invalidateQueries({ queryKey: merchantKeys.all }),
  });
  const error = create.error instanceof ApiError ? create.error.problem.detail : create.error ? "Twofold did not answer." : "";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim().length >= 2) create.mutate();
  }

  return (
    <section className="animate-fade-up space-y-5" aria-labelledby="shop-title">
      <div className="space-y-1">
        <h1 id="shop-title" className="font-display text-title text-ink">
          Become a merchant
        </h1>
        <p className="text-body text-ink-muted">
          Get a QR your customers scan to pay you. They pay no fee; 1% of each sale goes to Twofold.
        </p>
      </div>
      <form className="space-y-4" onSubmit={onSubmit}>
        <div className="space-y-2">
          <Label htmlFor="shop-name">Shop name</Label>
          <Input
            id="shop-name"
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            placeholder="Hawassa Buna"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="shop-category">Category</Label>
          <select
            id="shop-category"
            value={category}
            onChange={(event) => setCategory(event.target.value as MerchantCategory)}
            className="h-12 w-full rounded-md border border-line bg-surface px-3 text-body text-ink"
          >
            {MERCHANT_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        {error ? (
          <p className="text-body text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="w-full" size="lg" disabled={create.isPending || name.trim().length < 2}>
          {create.isPending ? "Creating…" : "Create my shop QR"}
        </Button>
      </form>
    </section>
  );
}

function NeedsTierTwo({ loading }: { loading: boolean }) {
  if (loading) return <ShopScreenSkeleton />;
  return (
    <section className="animate-fade-up space-y-3" aria-labelledby="shop-title">
      <h1 id="shop-title" className="font-display text-title text-ink">
        Merchants are tier 2
      </h1>
      <p className="text-body text-ink-muted">
        Add your business name, TIN, and trade licence to reach tier 2. Then you can open a shop and show a QR.
      </p>
      <Link href="/profile" className="inline-flex text-body font-semibold text-highland">
        Go to profile
      </Link>
    </section>
  );
}

function ShopScreenSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading your shop">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="mx-auto h-64 w-64" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}
