/**
 * Status copy for pending cash (design-system §8 / StatusChip rule):
 * every non-final state includes a reason and a next step. Never a bare spinner.
 */

import { simulatorFate } from "@/lib/money-status/simulator";

export type TimelineTone = "pending" | "done" | "failed" | "neutral";

export type StatusCopy = {
  status: string;
  title: string;
  reason: string;
  next: string;
  tone: TimelineTone;
};

export type TimelineStep = {
  id: string;
  label: string;
  detail: string;
  state: "done" | "current" | "upcoming" | "failed";
};

const TOPUP: Record<string, StatusCopy> = {
  pending: {
    status: "pending",
    title: "Waiting on the provider",
    reason: "Your top-up is with the rail. Money is not in Twofold yet.",
    next: "Approve in the provider if asked. We credit you when they confirm.",
    tone: "pending",
  },
  completed: {
    status: "completed",
    title: "Top-up recorded",
    reason: "The provider confirmed. This amount is on your available balance.",
    next: "You can send or cash out within your limits.",
    tone: "done",
  },
  failed: {
    status: "failed",
    title: "Provider declined",
    reason: "The rail refused this top-up. Nothing was added to your wallet.",
    next: "Try again with another amount, or pick a different provider.",
    tone: "failed",
  },
  expired: {
    status: "expired",
    title: "This top-up expired",
    reason: "No confirmation arrived in time. Nothing was added.",
    next: "Start a new top-up when you are ready.",
    tone: "failed",
  },
};

const CASHOUT: Record<string, StatusCopy> = {
  processing: {
    status: "processing",
    title: "Cash-out in progress",
    reason: "Funds are held so they cannot be spent twice while the rail pays out.",
    next: "Stay on this screen. We update when the provider answers.",
    tone: "pending",
  },
  needs_review: {
    status: "needs_review",
    title: "Under review",
    reason: "The payout needs a human check with the provider. Funds stay held.",
    next: "We will finish this as completed or refunded. Nothing else to do now.",
    tone: "pending",
  },
  completed: {
    status: "completed",
    title: "Cashed out",
    reason: "The provider paid your destination.",
    next: "Open the receipt if you need the reference.",
    tone: "done",
  },
  failed: {
    status: "failed",
    title: "Cash-out failed — refunded",
    reason: "The rail could not pay out. The hold is released and your available balance is back.",
    next: "Check the destination, then try again if you still need the cash.",
    tone: "failed",
  },
};

const FALLBACK: StatusCopy = {
  status: "unknown",
  title: "Checking status",
  reason: "Twofold is waiting for the next update.",
  next: "This screen refreshes on its own.",
  tone: "neutral",
};

export function topUpStatusCopy(status: string): StatusCopy {
  return TOPUP[status] ?? { ...FALLBACK, status };
}

export function cashOutStatusCopy(status: string): StatusCopy {
  return CASHOUT[status] ?? { ...FALLBACK, status };
}

export function topUpTimeline(status: string, providerLabel: string): TimelineStep[] {
  const checkout: TimelineStep = {
    id: "checkout",
    label: `Sent to ${providerLabel}`,
    detail: "Checkout opened with the provider.",
    state: "done",
  };
  const waiting: TimelineStep = {
    id: "waiting",
    label: "Waiting for confirmation",
    detail: "We credit only after a signed webhook.",
    state: "upcoming",
  };
  const final: TimelineStep = {
    id: "final",
    label: "Balance updated",
    detail: "Available balance reflects this top-up.",
    state: "upcoming",
  };

  if (status === "pending") {
    waiting.state = "current";
  } else if (status === "completed") {
    waiting.state = "done";
    final.state = "done";
    final.label = "Credited";
    final.detail = "Your available balance includes this amount.";
  } else if (status === "failed" || status === "expired") {
    waiting.state = "failed";
    waiting.label = status === "expired" ? "Expired" : "Declined";
    waiting.detail =
      status === "expired"
        ? "No confirmation arrived in time."
        : "The provider refused. Nothing was added.";
    final.state = "upcoming";
    final.label = "No credit";
    final.detail = "Balance unchanged.";
  }

  return [checkout, waiting, final];
}

export function cashOutTimeline(status: string): TimelineStep[] {
  const held: TimelineStep = {
    id: "held",
    label: "Funds held",
    detail: "Moved to payouts pending so they cannot be spent twice.",
    state: "done",
  };
  const rail: TimelineStep = {
    id: "rail",
    label: "Provider payout",
    detail: "Waiting on the rail to pay your destination.",
    state: "upcoming",
  };
  const end: TimelineStep = {
    id: "end",
    label: "Settled or refunded",
    detail: "Completed pays the destination. Failed returns the hold.",
    state: "upcoming",
  };

  if (status === "processing") {
    rail.state = "current";
  } else if (status === "needs_review") {
    rail.state = "current";
    rail.label = "Needs review";
    rail.detail = "Finance is checking with the provider. Funds stay held.";
  } else if (status === "completed") {
    rail.state = "done";
    end.state = "done";
    end.label = "Paid out";
    end.detail = "The destination received the cash.";
  } else if (status === "failed") {
    rail.state = "failed";
    rail.label = "Provider failed";
    rail.detail = "The rail could not complete the payout.";
    end.state = "done";
    end.label = "Refunded";
    end.detail = "The hold is released. Available balance is back.";
  }

  return [held, rail, end];
}

/** Demo hint: amount_minor suffixes drive the simulator (provider package). */
export function topUpScenarioHint(amountMinor: number): string | null {
  switch (simulatorFate(amountMinor)) {
    case "decline":
      return "Ends in .13 — the simulator will decline this top-up.";
    case "delay":
      return "Ends in .77 — the simulator delays, then succeeds.";
    case "silent":
      return "Ends in .99 — the simulator stays silent (stays pending).";
    default:
      return null;
  }
}
