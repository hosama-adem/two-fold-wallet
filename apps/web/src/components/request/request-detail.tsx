"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { MoneyText } from "@/components/money/money-text";
import { SignInGate, useSessionGate } from "@/components/money-status/auth-gate";
import { RequestStatusChip } from "@/components/request/request-status-chip";
import { FeePreview } from "@/components/send/fee-preview";
import { PinSheet } from "@/components/send/pin-sheet";
import { ProblemScreen } from "@/components/send/problem-screen";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { homeKeys } from "@/hooks/use-home-data";
import { replaceRequest, requestKeys, useRequests } from "@/hooks/use-requests";
import { useTransferQuote } from "@/hooks/use-send-quote";
import { ApiError, type Problem } from "@/lib/api/problem";
import { parseFeeChangedMinor } from "@/lib/cashout/fee";
import {
  cancelMoneyRequest,
  declineMoneyRequest,
  payMoneyRequest,
  type MoneyRequest,
  type MoneyRequestList,
} from "@/lib/request/api";
import { describeRequestProblem } from "@/lib/request/problems";
import {
  buildPayHref,
  buildRequestsHref,
  parsePaySearch,
  resolvePayStep,
  type PayQuery,
  type RequestBox,
} from "@/lib/request/query";
import { formatRequestExpiry, quoteRecipient } from "@/lib/request/status";
import {
  browserAttemptStore,
  createAttemptSession,
  newIdempotencyKey,
  type AttemptFingerprint,
} from "@/lib/send/attempt";
import { isInlinePinProblem, type ProblemView } from "@/lib/send/problems";
import { createSingleFlight } from "@/lib/send/single-flight";

const PAY_ATTEMPT_KEY = "twofold.request-pay.attempt.v1";

function toProblem(err: unknown): Problem {
  if (err instanceof ApiError) return err.problem;
  return {
    status: 0,
    title: "Network",
    code: "network",
    detail: "Twofold did not answer.",
  };
}

type Found = { item: MoneyRequest; box: RequestBox };

export function RequestDetail({ id }: { id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const search = params.toString();
  const query = parsePaySearch(search);
  const queryRef = useRef(query);
  queryRef.current = query;

  const { ready, isAuthenticated } = useSessionGate();
  const incoming = useRequests("incoming", ready && isAuthenticated);
  const outgoing = useRequests("outgoing", ready && isAuthenticated);
  const found = findRequest(id, incoming.data?.items, outgoing.data?.items);

  const recipient = found ? quoteRecipient(found.item.counterparty) : "";
  const amountMinor = found?.item.amount_minor ?? 0;
  const canQuote = Boolean(found && found.box === "incoming" && found.item.status === "pending" && recipient);
  const priced = useTransferQuote(recipient, amountMinor, canQuote && isAuthenticated);

  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState<null | "pay" | "decline" | "cancel">(null);
  const [intent, setIntent] = useState<null | "decline" | "cancel">(null);
  const [blocker, setBlocker] = useState<Problem | null>(null);
  const [feeOverride, setFeeOverride] = useState<number | null>(null);
  const [paidRef, setPaidRef] = useState("");

  const flight = useRef(createSingleFlight());
  const attempts = useRef(createAttemptSession(browserAttemptStore(), newIdempotencyKey, PAY_ATTEMPT_KEY));
  const lastPin = useRef("");
  const qc = useQueryClient();

  const status = found?.item.status ?? "";
  const step: PayQuery["step"] = paidRef
    ? "done"
    : found
      ? resolvePayStep(query, status)
      : query.step;
  const quotedFee = priced.quote?.fee_minor ?? null;
  const feeMinor = feeOverride ?? quotedFee;
  const totalMinor = feeMinor == null ? null : amountMinor + feeMinor;
  const note = found?.item.note ?? "";

  useEffect(() => {
    if (!found || paidRef) return;
    const resolved = resolvePayStep(query, found.item.status);
    if (resolved !== query.step) {
      router.replace(buildPayHref(id, { step: resolved, ref: resolved === "done" ? query.ref : "" }, query));
    }
  }, [found, id, paidRef, query, router]);

  useEffect(() => {
    setPin("");
    if (step !== "pin") {
      setBlocker((current) => (current && isInlinePinProblem(current.code ?? "") ? null : current));
    }
  }, [step]);

  const blockerView = blocker ? describeRequestProblem(blocker, "pay") : null;
  const inlinePin = blockerView && isInlinePinProblem(blockerView.code) ? blockerView : null;
  const shownProblem = blockerView && !inlinePin ? blockerView : null;
  const nextPath = search ? `/requests/${id}?${search}` : `/requests/${id}`;

  useEffect(() => {
    const focusId = shownProblem ? "send-problem-title" : step === "pin" ? "pin-title" : "request-title";
    document.getElementById(focusId)?.focus();
  }, [shownProblem, step]);

  function go(next: PayQuery["step"], extra?: Partial<PayQuery>, mode: "push" | "replace" = "replace") {
    const href = buildPayHref(id, { step: next, ...extra }, queryRef.current);
    if (mode === "replace") router.replace(href);
    else router.push(href);
  }

  function fingerprint(): AttemptFingerprint | null {
    if (!found || feeMinor == null) return null;
    return {
      recipient: found.item.id,
      amountMinor: found.item.amount_minor,
      feeMinor,
      note,
    };
  }

  async function refreshMoney() {
    await Promise.allSettled([
      qc.invalidateQueries({ queryKey: requestKeys.all }),
      qc.invalidateQueries({ queryKey: homeKeys.wallets }),
      qc.invalidateQueries({ queryKey: homeKeys.recentTxns }),
      qc.invalidateQueries({ queryKey: homeKeys.me }),
    ]);
  }

  function remember(next: MoneyRequest, box: RequestBox) {
    qc.setQueryData<MoneyRequestList>(requestKeys.box(box), (current) => replaceRequest(current, next));
  }

  function submit(nextPin: string) {
    const fp = fingerprint();
    if (!found || !fp || feeMinor == null || busy) return;
    lastPin.current = nextPin;
    const key = attempts.current.ensure(fp);
    const requestId = found.item.id;
    const box = found.box;
    void flight.current.run(async () => {
      setBusy("pay");
      try {
        const result = await payMoneyRequest({
          id: requestId,
          pin: nextPin,
          expectedFeeMinor: feeMinor,
          idempotencyKey: key,
        });
        attempts.current.clear();
        remember(result.request, box);
        setPaidRef(result.transaction.reference);
        setBlocker(null);
        await refreshMoney();
        router.replace(
          buildPayHref(
            id,
            {
              step: "done",
              ref: result.transaction.reference,
              box,
              review: result.transaction.status === "needs_review",
            },
            queryRef.current,
          ),
        );
      } catch (err) {
        const problem = toProblem(err);
        if (
          problem.code === "invalid_pin" ||
          problem.code === "idempotency_key_reused" ||
          problem.code === "fee_changed"
        ) {
          attempts.current.rotate(fp);
        }
        if (problem.code === "fee_changed") {
          const nextFee = parseFeeChangedMinor(problem.detail);
          if (nextFee != null) setFeeOverride(nextFee);
          void priced.refetch();
        }
        setPin("");
        setBlocker(problem);
        if (problem.code === "fee_changed") go("view");
      } finally {
        setBusy(null);
      }
    });
  }

  function respond(kind: "decline" | "cancel") {
    if (!found || busy) return;
    const requestId = found.item.id;
    const box = found.box;
    void flight.current.run(async () => {
      setBusy(kind);
      try {
        const next = kind === "decline" ? await declineMoneyRequest(requestId) : await cancelMoneyRequest(requestId);
        remember(next, box);
        setIntent(null);
        setBlocker(null);
        await refreshMoney();
      } catch (err) {
        setBlocker(toProblem(err));
        setIntent(null);
      } finally {
        setBusy(null);
      }
    });
  }

  function onProblemAction(view: ProblemView) {
    setBlocker(null);
    switch (view.action) {
      case "retry":
        if (lastPin.current) submit(lastPin.current);
        else go("pin");
        return;
      case "pin":
        setPin("");
        go("pin");
        return;
      case "review":
        void priced.refetch();
        go("view");
        return;
      case "set-pin":
        router.push("/pin");
        return;
      case "login":
        router.push(`/login?next=${encodeURIComponent(nextPath)}`);
        return;
      case "home":
        router.push(view.code === "pin_locked" ? "/" : buildRequestsHref(found?.box ?? query.box));
        return;
      default:
        go("view");
    }
  }

  if (!ready || ((incoming.isLoading || outgoing.isLoading) && !found)) {
    return <DetailSkeleton />;
  }
  if (!isAuthenticated) return <SignInGate title="Request" next={nextPath} />;

  if (!found) {
    const failed = incoming.isError || outgoing.isError;
    return (
      <section className="space-y-3" role="alert">
        <h1 className="font-display text-title text-ink">{failed ? "Couldn’t load this request" : "Request not here"}</h1>
        <p className="text-body text-ink-muted">
          {failed
            ? "Twofold did not answer. Nothing was charged."
            : "This request is not in your inbox or outbox."}
        </p>
        {failed ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void incoming.refetch();
              void outgoing.refetch();
            }}
          >
            Try again
          </Button>
        ) : (
          <Link href={buildRequestsHref(query.box)} className="text-caption font-semibold text-highland">
            Back to requests
          </Link>
        )}
      </section>
    );
  }

  const item = found.item;
  const expiry = item.status === "pending" ? formatRequestExpiry(item.expires_at) : "";
  const receipt = paidRef || (item.status === "paid" ? query.ref : "");
  const showPaid = step === "done" && Boolean(receipt);
  const canPay = found.box === "incoming" && item.status === "pending";
  const canCancel = found.box === "outgoing" && item.status === "pending";

  return (
    <div className="space-y-5">
      <Link href={buildRequestsHref(found.box)} className="text-caption font-semibold text-highland">
        Requests
      </Link>

      {shownProblem ? (
        <ProblemScreen view={shownProblem} onAction={() => onProblemAction(shownProblem)} />
      ) : null}

      {!shownProblem && showPaid ? (
        <PaidStep item={item} receipt={receipt} box={found.box} review={query.review} />
      ) : null}

      {!shownProblem && !showPaid ? (
        <div
          className={step === "pin" ? "pointer-events-none opacity-40" : undefined}
          aria-hidden={step === "pin" ? true : undefined}
          inert={step === "pin"}
        >
          <section className="space-y-4" aria-labelledby="request-title">
            <div className="space-y-2">
              <RequestStatusChip status={item.status} />
              <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
                {item.counterparty.display_name}
              </h1>
              <p className="text-caption text-ink-muted">
                {item.counterparty.handle ? `@${item.counterparty.handle.replace(/^@/, "")}` : item.counterparty.phone_masked}
                {expiry ? ` · Expires ${expiry}` : ""}
              </p>
            </div>

            <MoneyText minor={item.amount_minor} currency={item.currency} className="text-amount-lg text-ink" />
            {note ? <p className="text-body text-ink">{note}</p> : null}

            {canPay && recipient ? (
              <FeePreview
                currency={item.currency}
                amountMinor={item.amount_minor}
                feeMinor={feeMinor}
                totalMinor={totalMinor}
                pending={priced.quoting && feeOverride == null}
                locked={feeMinor != null}
              />
            ) : null}

            {canPay && !recipient ? (
              <p className="text-body text-ink-muted" role="status">
                We price the fee from their @handle. This person does not have one yet, so Pay stays off. You can
                still decline.
              </p>
            ) : null}

            {canPay && recipient && priced.error && feeMinor == null ? (
              <div className="space-y-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-4" role="alert">
                <p className="font-display text-headline text-danger">Couldn’t price the fee</p>
                <p className="text-body text-ink-muted">Nothing moves until Twofold quotes this payment.</p>
                <Button type="button" variant="outline" onClick={() => void priced.refetch()}>
                  Try the quote again
                </Button>
              </div>
            ) : null}

            {canPay ? (
              <Button
                type="button"
                className="w-full"
                size="lg"
                disabled={feeMinor == null || priced.quoting || busy !== null}
                onClick={() => go("pin", { box: found.box })}
              >
                Pay
              </Button>
            ) : null}

            {canPay && intent !== "decline" ? (
              <Button type="button" variant="outline" className="w-full" disabled={busy !== null} onClick={() => setIntent("decline")}>
                Decline
              </Button>
            ) : null}

            {canPay && intent === "decline" ? (
              <ConfirmIntent
                title="Decline this request?"
                body="Nothing moves. They will see it as declined."
                confirmLabel="Decline"
                busy={busy === "decline"}
                onConfirm={() => respond("decline")}
                onKeep={() => setIntent(null)}
              />
            ) : null}

            {canCancel && intent !== "cancel" ? (
              <Button type="button" variant="outline" className="w-full" disabled={busy !== null} onClick={() => setIntent("cancel")}>
                Cancel request
              </Button>
            ) : null}

            {canCancel && intent === "cancel" ? (
              <ConfirmIntent
                title="Cancel this request?"
                body="Nothing moves. They can no longer pay it."
                confirmLabel="Cancel request"
                busy={busy === "cancel"}
                onConfirm={() => respond("cancel")}
                onKeep={() => setIntent(null)}
              />
            ) : null}

            {!canPay && !canCancel ? (
              <p className="text-body text-ink-muted">This request is closed. Nothing further will move.</p>
            ) : null}
          </section>
        </div>
      ) : null}

      {!shownProblem && step === "pin" && canPay ? (
        <PinSheet
          sending={busy === "pay"}
          pinLength={pin.length}
          problem={inlinePin}
          closeLabel="Back to the request"
          onDigit={(digit) => {
            if (busy || blocker || pin.length >= 4) return;
            const next = `${pin}${digit}`.slice(0, 4);
            setPin(next);
            if (next.length === 4) submit(next);
          }}
          onBackspace={() => {
            if (busy || blocker) return;
            setPin((current) => current.slice(0, -1));
          }}
          onClose={() => {
            if (busy) return;
            go("view");
          }}
          onDismissProblem={() => {
            setBlocker(null);
            setPin("");
          }}
        />
      ) : null}
    </div>
  );
}

function PaidStep({
  item,
  receipt,
  box,
  review,
}: {
  item: MoneyRequest;
  receipt: string;
  box: RequestBox;
  review: boolean;
}) {
  const safe = /^TF-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(receipt);
  return (
    <section className="animate-fade-up space-y-4" aria-labelledby="request-title">
      <p
        className={
          review
            ? "text-caption font-semibold text-warning"
            : "text-caption font-semibold uppercase tracking-[0.14em] text-highland"
        }
      >
        {review ? "Needs a quick review" : "Paid"}
      </p>
      <h1 id="request-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
        {review ? "Held" : "Request paid"}
      </h1>
      <p className="max-w-sm text-body text-ink-muted">
        {review
          ? "This payment needs a quick review. The amount stays reserved until we finish it or put it back."
          : `${item.counterparty.display_name} has the money. A second tap will not charge again.`}
      </p>
      <MoneyText minor={item.amount_minor} currency={item.currency} className="text-amount-lg text-highland" />
      {safe ? (
        <Link
          href={`/activity/${encodeURIComponent(receipt)}`}
          className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground"
        >
          View receipt
        </Link>
      ) : null}
      <Link href={buildRequestsHref(box)} className="block text-center text-caption font-semibold text-highland">
        Back to requests
      </Link>
    </section>
  );
}

function ConfirmIntent({
  title,
  body,
  confirmLabel,
  busy,
  onConfirm,
  onKeep,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onKeep: () => void;
}) {
  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface px-4 py-4" role="group" aria-label={title}>
      <p className="font-display text-headline text-ink">{title}</p>
      <p className="text-body text-ink-muted">{body}</p>
      <Button type="button" variant="destructive" className="w-full" disabled={busy} onClick={onConfirm}>
        {busy ? "Recording…" : confirmLabel}
      </Button>
      <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={onKeep}>
        Keep it
      </Button>
    </div>
  );
}

function findRequest(
  id: string,
  incoming: MoneyRequest[] | undefined,
  outgoing: MoneyRequest[] | undefined,
): Found | null {
  const fromIn = incoming?.find((item) => item.id === id);
  if (fromIn) return { item: fromIn, box: "incoming" };
  const fromOut = outgoing?.find((item) => item.id === id);
  if (fromOut) return { item: fromOut, box: "outgoing" };
  return null;
}

function DetailSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading request">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-16 w-40" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
