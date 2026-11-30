"use client";

import { useQuery } from "@tanstack/react-query";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { lookupRecipient, previewTransfer } from "@/lib/send/api";

export function useRecipientLookup(q: string) {
  const trimmed = q.trim();
  return useQuery({
    queryKey: ["recipient-lookup", trimmed],
    enabled: trimmed.length >= 3,
    retry: false,
    queryFn: () => lookupRecipient(trimmed),
  });
}

export function useTransferQuote(recipient: string, amountMinor: number, enabled: boolean) {
  const debounced = useDebouncedValue(amountMinor, 200);
  const query = useQuery({
    queryKey: ["transfer-preview", recipient, debounced],
    enabled: enabled && recipient.trim().length > 0 && debounced > 0,
    retry: false,
    queryFn: () => previewTransfer({ recipient: recipient.trim(), amountMinor: debounced }),
  });

  const quote =
    query.data && query.data.amount_minor === amountMinor && debounced === amountMinor
      ? query.data
      : null;
  const quoting = enabled && amountMinor > 0 && !quote && !(query.isError && debounced === amountMinor);
  const error = query.isError && debounced === amountMinor ? query.error : null;

  return { quote, quoting, error, refetch: query.refetch };
}
