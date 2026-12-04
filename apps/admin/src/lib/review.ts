import { formatLimit, shortId, tierLabel } from "@/lib/format";

export type FreezeMode = "none" | "debit" | "full";

export type TierLimits = {
  per_txn_minor: number;
  daily_minor: number;
  monthly_minor: number;
  max_balance_minor: number;
  can_withdraw: boolean;
};

export type Decision =
  | { kind: "approve"; name: string; currentTier: number; targetTier: number; limits: TierLimits }
  | { kind: "reject"; name: string; currentTier: number; targetTier: number }
  | { kind: "freeze"; name: string; walletId: string; mode: "debit" | "full"; currentMode: FreezeMode }
  | { kind: "unfreeze"; name: string; walletId: string; currentMode: FreezeMode }
  | { kind: "post-adjustment"; amount: string }
  | { kind: "reject-adjustment"; amount: string }
  | { kind: "release-hold"; name: string; amount: string; recipient: string }
  | { kind: "return-hold"; name: string; amount: string }
  | { kind: "clear-flag"; name: string }
  | { kind: "confirm-flag"; name: string };

export type Consequences = {
  title: string;
  /** What will happen, in order, in plain words. */
  effects: string[];
  confirmLabel: string;
  tone: "go" | "stop";
};

export const AUDIT_NOTE = "Your name, your reason, and the state before and after are written to the audit log.";

export const MIN_REASON = 3;
export const MAX_REASON = 200;

export function reasonProblem(reason: string): string | null {
  const n = [...reason.trim()].length;
  if (n < MIN_REASON) return `Write a reason of at least ${MIN_REASON} characters.`;
  if (n > MAX_REASON) return `Keep the reason under ${MAX_REASON} characters.`;
  return null;
}

/** Exactly what a decision will do, said before it is done. */
export function consequences(d: Decision): Consequences {
  switch (d.kind) {
    case "approve": {
      const raises = d.targetTier > d.currentTier;
      const l = d.limits;
      return {
        title: `Approve ${tierLabel(d.targetTier)} for ${d.name}`,
        effects: raises
          ? [
              `${d.name} moves from ${tierLabel(d.currentTier)} to ${tierLabel(d.targetTier)} the moment you confirm.`,
              `Their limits become ${formatLimit(l.per_txn_minor)} per transfer, ${formatLimit(l.daily_minor)} a day, and ${formatLimit(l.monthly_minor)} a month, with a balance cap of ${formatLimit(l.max_balance_minor)}.`,
              l.can_withdraw ? "They can cash out to a bank or mobile money." : "Cash-out stays off on this tier.",
            ]
          : [
              `${d.name} is already on ${tierLabel(d.currentTier)}, so their tier and limits do not change.`,
              "The application is marked approved.",
            ],
        confirmLabel: raises ? `Approve and move to Tier ${d.targetTier}` : "Approve application",
        tone: "go",
      };
    }
    case "reject":
      return {
        title: `Reject ${d.name}'s application for ${tierLabel(d.targetTier)}`,
        effects: [
          `${d.name} stays on ${tierLabel(d.currentTier)}. Their limits do not change.`,
          "This application closes. They can send a new one.",
        ],
        confirmLabel: "Reject application",
        tone: "stop",
      };
    case "freeze": {
      const wallet = `wallet ••${shortId(d.walletId)}`;
      const effects =
        d.mode === "debit"
          ? [
              `${d.name} can no longer send money or cash out from ${wallet}.`,
              d.currentMode === "full"
                ? "Money sent to them starts arriving again."
                : "Money sent to them still arrives.",
            ]
          : [
              `No money moves in or out of ${wallet}: no sending, no cash-out.`,
              "Transfers to them are refused until the wallet is unfrozen.",
            ];
      effects.push("This starts the moment you confirm.");
      return {
        title: d.mode === "debit" ? `Freeze sending for ${d.name}` : `Freeze everything for ${d.name}`,
        effects,
        confirmLabel: d.mode === "debit" ? "Freeze sending" : "Freeze everything",
        tone: "stop",
      };
    }
    case "unfreeze":
      return {
        title: `Unfreeze ${d.name}'s wallet`,
        effects: [
          `${d.name} can send, receive, and cash out from wallet ••${shortId(d.walletId)} again.`,
          "This starts the moment you confirm.",
        ],
        confirmLabel: "Unfreeze wallet",
        tone: "go",
      };
    case "post-adjustment":
      return {
        title: `Post this adjustment of ${d.amount}`,
        effects: [
          "A journal is written. The debits equal the credits, and that is what moves the books.",
          "No balance is edited by hand.",
          "Undoing it later is another adjustment, drafted by someone and approved by someone else.",
        ],
        confirmLabel: "Approve and post the journal",
        tone: "go",
      };
    case "reject-adjustment":
      return {
        title: `Reject this adjustment of ${d.amount}`,
        effects: [
          "No journal is written. No balance changes.",
          "The draft stays on the record as rejected, with your reason.",
        ],
        confirmLabel: "Reject adjustment",
        tone: "stop",
      };
    case "release-hold":
      return {
        title: `Release ${d.amount} to ${d.recipient}`,
        effects: [
          `The reserved amount is posted once. ${d.recipient} receives it, and ${d.name}'s available balance stays where the hold left it.`,
          "A second release does nothing. The payment cannot complete twice.",
          `${d.name} is not told this was reviewed for anything other than a quick check.`,
        ],
        confirmLabel: "Release the payment",
        tone: "go",
      };
    case "return-hold":
      return {
        title: `Return ${d.amount} to ${d.name}`,
        effects: [
          "No journal is posted. The reservation goes back to available balance.",
          "The payment is marked failed, and the amount is back on their available balance.",
          `${d.name} is never told this was anything other than a payment that did not finish.`,
        ],
        confirmLabel: "Return the money",
        tone: "stop",
      };
    case "clear-flag":
      return {
        title: `Clear the flag on ${d.name}`,
        effects: [
          "The payment already settled. Clearing the flag does not move money.",
          "The flag closes as cleared, with your note.",
        ],
        confirmLabel: "Clear the flag",
        tone: "go",
      };
    case "confirm-flag":
      return {
        title: `Confirm the flag on ${d.name}`,
        effects: [
          "The payment already settled. Confirming the flag does not move money and does not freeze the account.",
          "The flag closes as confirmed, with your note.",
        ],
        confirmLabel: "Confirm the flag",
        tone: "stop",
      };
  }
}

export const FREEZE_LABEL: Record<FreezeMode, string> = {
  none: "Not frozen",
  debit: "Send-only freeze",
  full: "Full freeze",
};

export const ACTION_LABEL: Record<string, string> = {
  "kyc.approved": "Approved KYC",
  "kyc.rejected": "Rejected KYC",
  "wallet.frozen": "Froze wallet",
  "wallet.unfrozen": "Unfroze wallet",
  "risk.released": "Released a held payment",
  "risk.rejected": "Returned a held payment",
};
