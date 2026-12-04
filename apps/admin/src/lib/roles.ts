import type { components } from "@/api/schema";

export type StaffRole = components["schemas"]["StaffRole"];
export type StaffPermission = components["schemas"]["StaffPermission"];
export type StaffProfile = components["schemas"]["StaffProfile"];
export type StaffListItem = components["schemas"]["StaffListItem"];

export const ROLE_LABEL: Record<StaffRole, string> = {
  support: "Support",
  compliance: "Compliance",
  finance: "Finance",
  admin: "Admin",
};

export const ROLE_SUMMARY: Record<StaffRole, string> = {
  support: "Helps customers. Can look people up, cannot change money or limits.",
  compliance: "Reviews identity and held payments. Can freeze accounts and read the audit trail.",
  finance: "Watches the books. Drafts adjustments and approves someone else's. Reads the ledger and settlement reports.",
  admin: "Runs the console. Manages staff accounts and reads the audit trail.",
};

export const PERMISSION_LABEL: Record<StaffPermission, string> = {
  "users.read": "Look up customers",
  "kyc.review": "Review KYC applications",
  "users.freeze": "Freeze and unfreeze accounts",
  "ledger.read": "Read the ledger",
  "reports.read": "Read settlement and integrity reports",
  "adjustments.draft": "Draft manual adjustments",
  "adjustments.approve": "Approve or reject someone else's adjustments",
  "staff.manage": "Manage staff accounts",
  "audit.read": "Read the audit trail",
  "risk.review": "Review held payments",
};
