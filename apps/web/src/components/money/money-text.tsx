import {
  amountInWords,
  amountInWordsSigned,
  formatMoney,
  formatSignedMoney,
  hiddenMoney,
} from "@/lib/money";
import { cn } from "@/lib/utils";

type MoneyTextProps = {
  minor: number;
  currency: string;
  hidden?: boolean;
  signed?: boolean;
  className?: string;
  live?: boolean;
};

/**
 * Mono amount for eyes; words for screen readers.
 * When hidden, visuals mask digits and SR hears "amount hidden" — no leak.
 */
export function MoneyText({
  minor,
  currency,
  hidden = false,
  signed = false,
  className,
  live = false,
}: MoneyTextProps) {
  const visible = hidden
    ? hiddenMoney(currency)
    : signed
      ? formatSignedMoney(minor, currency)
      : formatMoney(minor, currency);

  const spoken = hidden
    ? "amount hidden"
    : signed
      ? amountInWordsSigned(minor, currency)
      : amountInWords(minor, currency);

  return (
    <span
      className={cn("font-mono tabular-nums tracking-tight", className)}
      {...(live ? { "aria-live": "polite" as const } : {})}
    >
      <span aria-hidden="true">{visible}</span>
      <span className="sr-only">{spoken}</span>
    </span>
  );
}
