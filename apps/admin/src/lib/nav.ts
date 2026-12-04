import type { StaffPermission } from "@/lib/roles";

export type NavIcon = "overview" | "users" | "kyc" | "ledger" | "reports" | "adjustments" | "staff" | "audit" | "risk";

export type NavItem = {
  label: string;
  href: string;
  icon: NavIcon;
  /** null: every signed-in staff member sees it. An array means any one of them. */
  permission: StaffPermission | readonly StaffPermission[] | null;
  /** "soon" items show the role what is coming without linking anywhere. */
  status: "ready" | "soon";
};

export const NAV: readonly NavItem[] = [
  { label: "Overview", href: "/", icon: "overview", permission: null, status: "ready" },
  { label: "Customers", href: "/customers", icon: "users", permission: "users.read", status: "ready" },
  { label: "KYC review", href: "/kyc", icon: "kyc", permission: "kyc.review", status: "ready" },
  { label: "Risk queue", href: "/risk", icon: "risk", permission: "risk.review", status: "ready" },
  { label: "Transactions", href: "/transactions", icon: "ledger", permission: "ledger.read", status: "ready" },
  { label: "Integrity", href: "/integrity", icon: "reports", permission: "reports.read", status: "ready" },
  {
    label: "Adjustments",
    href: "/adjustments",
    icon: "adjustments",
    permission: ["adjustments.draft", "adjustments.approve"],
    status: "ready",
  },
  { label: "Audit trail", href: "/audit", icon: "audit", permission: "audit.read", status: "ready" },
  { label: "Staff", href: "/staff", icon: "staff", permission: "staff.manage", status: "ready" },
];

/** The sidebar for a role: only what its permissions allow, nothing greyed out. */
export function navFor(permissions: readonly StaffPermission[]): NavItem[] {
  const held = new Set(permissions);
  return NAV.filter((item) => holds(held, item.permission));
}

function holds(held: Set<StaffPermission>, permission: NavItem["permission"]): boolean {
  if (permission === null) return true;
  const needed = Array.isArray(permission) ? permission : [permission];
  return needed.some((p) => held.has(p));
}

/** Whether the current path belongs to a nav item (Overview matches only "/"). */
export function isActive(item: NavItem, pathname: string): boolean {
  if (item.href === "/") return pathname === "/";
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
