import type { Problem } from "@/lib/api/problem";
import { formatMoney } from "@/lib/money";

export type ProblemAction =
  | "retry"
  | "amount"
  | "recipient"
  | "review"
  | "pin"
  | "set-pin"
  | "home"
  | "login";

export type ProblemView = {
  code: string;
  title: string;
  body: string;
  action: ProblemAction;
  actionLabel: string;
};

type Copy = {
  title: string;
  fallback: string;
  action: ProblemAction;
  actionLabel: string;
};

const COPY: Record<string, Copy> = {
  not_found: {
    title: "No one by that name",
    fallback: "Check the phone number or @handle and search again.",
    action: "recipient",
    actionLabel: "Search again",
  },
  insufficient_funds: {
    title: "Not enough to send",
    fallback: "Your available balance does not cover the amount plus the fee.",
    action: "amount",
    actionLabel: "Change amount",
  },
  self_transfer: {
    title: "That's your wallet",
    fallback: "Send to someone else. A transfer to yourself does not move.",
    action: "recipient",
    actionLabel: "Choose someone else",
  },
  wallet_frozen: {
    title: "Wallet is frozen",
    fallback: "This wallet cannot send right now. Nothing moved.",
    action: "home",
    actionLabel: "Back home",
  },
  fee_changed: {
    title: "The fee changed",
    fallback: "The quote no longer matches. Nothing moved. Review the new total.",
    action: "review",
    actionLabel: "Review the new fee",
  },
  limit_exceeded: {
    title: "Over your limit",
    fallback: "This transfer is past what your tier allows today.",
    action: "amount",
    actionLabel: "Change amount",
  },
  invalid_pin: {
    title: "PIN doesn't match",
    fallback: "That PIN is wrong. Try again.",
    action: "pin",
    actionLabel: "Try PIN again",
  },
  pin_locked: {
    title: "PIN is locked",
    fallback: "Too many wrong PINs. Sending is paused until the lock lifts.",
    action: "home",
    actionLabel: "Back home",
  },
  pin_not_set: {
    title: "Set a PIN first",
    fallback: "Sending needs a transaction PIN. Login stays on your password.",
    action: "set-pin",
    actionLabel: "Set PIN",
  },
  request_in_progress: {
    title: "Still recording",
    fallback: "This attempt is already in progress. A retry will not create a second transfer.",
    action: "retry",
    actionLabel: "Check again",
  },
  idempotency_key_reused: {
    title: "Start this attempt again",
    fallback: "Those details differ from the attempt already sent. Nothing new moved.",
    action: "pin",
    actionLabel: "Enter PIN again",
  },
  validation_failed: {
    title: "Check the details",
    fallback: "The amount or recipient needs a correction before we can send.",
    action: "amount",
    actionLabel: "Edit amount",
  },
  unauthorized: {
    title: "Sign in to send",
    fallback: "Your session ended. Sign in, then send again.",
    action: "login",
    actionLabel: "Log in",
  },
  idempotency_key_required: {
    title: "Attempt was not marked",
    fallback: "The send did not include an attempt id. Try again from the PIN.",
    action: "pin",
    actionLabel: "Enter PIN again",
  },
  idempotency_key_invalid: {
    title: "Attempt was not marked",
    fallback: "The attempt id was not valid. Try again from the PIN.",
    action: "pin",
    actionLabel: "Enter PIN again",
  },
  rate_limited: {
    title: "Slow down a moment",
    fallback: "Too many tries. Wait, then send again. Nothing moved.",
    action: "review",
    actionLabel: "Back to review",
  },
  network: {
    title: "No answer yet",
    fallback: "Twofold did not answer. Retry uses this same attempt, so it cannot send twice.",
    action: "retry",
    actionLabel: "Retry this attempt",
  },
  bad_request: {
    title: "Check the details",
    fallback: "Something in the request was not usable. Nothing moved.",
    action: "review",
    actionLabel: "Back to review",
  },
  internal_error: {
    title: "We could not record it",
    fallback: "The server failed before confirming. Nothing is marked sent. You can retry this attempt.",
    action: "retry",
    actionLabel: "Retry this attempt",
  },
};

function limitBody(problem: Problem, fallback: string): string {
  const room =
    typeof problem.remaining_minor === "number"
      ? formatMoney(problem.remaining_minor, "ETB")
      : null;
  switch (problem.limit) {
    case "per_txn":
      return room
        ? `One transfer can be at most ${room} on your tier.`
        : "This transfer is over your per-transaction limit.";
    case "daily":
      return room ? `You can still send ${room} today.` : "You have hit today's sending limit.";
    case "monthly":
      return room
        ? `You can still send ${room} this month.`
        : "You have hit this month's sending limit.";
    case "max_balance":
      return "The recipient cannot hold this much more at their tier.";
    default:
      return problem.detail?.trim() || fallback;
  }
}

function pinBody(problem: Problem, fallback: string): string {
  const tries = problem.tries_remaining;
  if (tries === 1) return "That PIN is wrong. 1 try left before it locks.";
  if (typeof tries === "number" && tries > 1) {
    return `That PIN is wrong. ${tries} tries left.`;
  }
  return problem.detail?.trim() || fallback;
}

export function describeSendProblem(problem: Problem): ProblemView {
  const code = problem.code || "unknown";
  const copy = COPY[code] ?? {
    title: "Transfer did not send",
    fallback: "Nothing moved. You can go back and try again.",
    action: "review" as const,
    actionLabel: "Back to review",
  };

  let body = problem.detail?.trim() || copy.fallback;
  if (code === "limit_exceeded") body = limitBody(problem, copy.fallback);
  if (code === "invalid_pin") body = pinBody(problem, copy.fallback);
  if (code === "fee_changed" || code === "network" || code === "request_in_progress") {
    body = copy.fallback;
  }

  return {
    code,
    title: copy.title,
    body,
    action: copy.action,
    actionLabel: copy.actionLabel,
  };
}

/** Codes worth a full screen. A wrong PIN stays inside the sheet. */
export function isInlinePinProblem(code: string): boolean {
  return code === "invalid_pin";
}
