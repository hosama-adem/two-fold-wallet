import type { components } from "@/api/schema";

export type AuditEntry = components["schemas"]["AuditEntry"];
export type ActorKind = components["schemas"]["ActorKind"];

export type AuditFilters = {
  q: string;
  action: string;
  actor_kind: "" | ActorKind;
  from: string;
  to: string;
};

export const EMPTY_AUDIT: AuditFilters = { q: "", action: "", actor_kind: "", from: "", to: "" };

const ACTORS: readonly ActorKind[] = ["user", "staff", "system", "anonymous"];

export const ACTOR_LABEL: Record<ActorKind, string> = {
  user: "Customer",
  staff: "Staff",
  system: "System",
  anonymous: "Anonymous",
};

const ACTION_LABEL: Record<string, string> = {
  "login.success": "Signed in",
  "login.failure": "Failed sign-in",
  "staff.login.success": "Signed in to the console",
  "staff.login.failure": "Failed console sign-in",
  "staff.logout": "Signed out",
  "staff.created": "Created a staff account",
  "staff.totp.enrolled": "Set up an authenticator",
  "staff.lockout": "Locked a staff sign-in",
  "kyc.approved": "Approved KYC",
  "kyc.rejected": "Rejected KYC",
  "wallet.frozen": "Froze a wallet",
  "wallet.unfrozen": "Unfroze a wallet",
  "adjustment.created": "Drafted an adjustment",
  "adjustment.approved": "Approved an adjustment",
  "adjustment.rejected": "Rejected an adjustment",
  "pin.set": "Set a PIN",
  "pin.change": "Changed a PIN",
  "pin.failure": "Wrong PIN",
  "pin.lockout": "Locked a PIN",
  "session.revoke": "Revoked a session",
  "session.logout": "Signed out",
};

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action.replaceAll(".", " · ");
}

export function auditFiltersFromParams(params: URLSearchParams): AuditFilters {
  const kind = params.get("actor_kind") ?? "";
  return {
    q: params.get("q") ?? "",
    action: params.get("action") ?? "",
    actor_kind: ACTORS.includes(kind as ActorKind) ? (kind as ActorKind) : "",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
  };
}

export function auditFiltersToParams(f: AuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (f.q) params.set("q", f.q);
  if (f.action) params.set("action", f.action);
  if (f.actor_kind) params.set("actor_kind", f.actor_kind);
  if (f.from) params.set("from", f.from);
  if (f.to) params.set("to", f.to);
  return params;
}

/** The sentence under an audit row: the reason, when the row has one. */
export function summaryReason(summary: { [key: string]: unknown }): string {
  const reason = summary.reason;
  return typeof reason === "string" ? reason : "";
}

export function summaryTransactionId(summary: { [key: string]: unknown }): string | null {
  const after = summary.after;
  if (!after || typeof after !== "object") return null;
  const id = (after as { transaction_id?: unknown }).transaction_id;
  return typeof id === "string" ? id : null;
}
