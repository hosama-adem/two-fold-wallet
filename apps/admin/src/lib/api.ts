"use client";

import createClient from "openapi-fetch";

import type { components, paths } from "@/api/schema";
import { ApiError, type Problem } from "@/lib/problem";
import type { StaffListItem, StaffProfile } from "@/lib/roles";

export type LoginStep = components["schemas"]["StaffLoginStep"];
export type CustomerSummary = components["schemas"]["CustomerSummary"];
export type CustomerDetail = components["schemas"]["CustomerDetail"];
export type CustomerWallet = components["schemas"]["CustomerWallet"];
export type StaffAction = components["schemas"]["StaffAction"];
export type KycItem = components["schemas"]["KycItem"];
export type KycDecision = components["schemas"]["KycDecision"];
export type WalletFreeze = components["schemas"]["WalletFreeze"];
export type KycQueue = "waiting" | "decided";
export type TransactionPage = components["schemas"]["TransactionPage"];
export type TransactionSummary = components["schemas"]["TransactionSummary"];
export type TransactionDetail = components["schemas"]["TransactionDetail"];
export type Journal = components["schemas"]["Journal"];
export type JournalLine = components["schemas"]["JournalLine"];
export type ProviderPayment = components["schemas"]["ProviderPayment"];
export type IntegrityOverview = components["schemas"]["IntegrityOverview"];
export type IntegrityReport = components["schemas"]["IntegrityReport"];
export type IntegrityReportSummary = components["schemas"]["IntegrityReportSummary"];
export type IntegrityKind = components["schemas"]["IntegrityKind"];
export type CheckRun = components["schemas"]["CheckRun"];
export type TransactionQuery = NonNullable<paths["/admin/v1/transactions"]["get"]["parameters"]["query"]>;

/** What the browser sees of a session: the token stays in the httpOnly cookie. */
export type SignedIn = { expires_in: number; staff: StaffProfile };

const api = createClient<paths>({ baseUrl: "", credentials: "same-origin" });

async function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): Promise<T> {
  if (result.response.ok && result.data !== undefined) return result.data;
  const problem = (result.error ?? {
    status: result.response.status,
    title: "Error",
    detail: "Request failed",
    code: "unknown",
  }) as Problem;
  throw new ApiError(result.response.status, problem);
}

export async function login(email: string, password: string): Promise<LoginStep> {
  return unwrap(await api.POST("/admin/v1/auth/login", { body: { email, password } }));
}

export async function enrolTotp(challengeToken: string, code: string): Promise<SignedIn> {
  const data = await unwrap(
    await api.POST("/admin/v1/auth/totp/enrol", { body: { challenge_token: challengeToken, code } }),
  );
  return data as unknown as SignedIn;
}

export async function verifyTotp(challengeToken: string, code: string): Promise<SignedIn> {
  const data = await unwrap(
    await api.POST("/admin/v1/auth/totp/verify", { body: { challenge_token: challengeToken, code } }),
  );
  return data as unknown as SignedIn;
}

export async function getMe(): Promise<StaffProfile> {
  return unwrap(await api.GET("/admin/v1/auth/me"));
}

export async function logout(): Promise<void> {
  const { response } = await api.POST("/admin/v1/auth/logout");
  if (!response.ok && response.status !== 401) {
    throw new ApiError(response.status, { code: "logout_failed", detail: "Could not sign out." });
  }
}

export async function listStaff(): Promise<StaffListItem[]> {
  const data = await unwrap(await api.GET("/admin/v1/staff"));
  return data.items;
}

export async function searchCustomers(q: string): Promise<CustomerSummary[]> {
  const query = q.trim() ? { q: q.trim() } : {};
  const data = await unwrap(await api.GET("/admin/v1/users", { params: { query } }));
  return data.items;
}

export async function getCustomer(id: string): Promise<CustomerDetail> {
  return unwrap(await api.GET("/admin/v1/users/{id}", { params: { path: { id } } }));
}

export async function listStaffActions(id: string): Promise<StaffAction[]> {
  const data = await unwrap(await api.GET("/admin/v1/users/{id}/staff-actions", { params: { path: { id } } }));
  return data.items;
}

export async function listKyc(queue: KycQueue): Promise<KycItem[]> {
  const data = await unwrap(await api.GET("/admin/v1/kyc/submissions", { params: { query: { queue } } }));
  return data.items;
}

export async function decideKyc(id: string, approve: boolean, reason: string): Promise<KycDecision> {
  const params = { path: { id } };
  const body = { reason };
  return unwrap(
    approve
      ? await api.POST("/admin/v1/kyc/submissions/{id}/approve", { params, body })
      : await api.POST("/admin/v1/kyc/submissions/{id}/reject", { params, body }),
  );
}

export async function freezeWallet(id: string, mode: "debit" | "full", reason: string): Promise<WalletFreeze> {
  return unwrap(await api.POST("/admin/v1/wallets/{id}/freeze", { params: { path: { id } }, body: { mode, reason } }));
}

export async function unfreezeWallet(id: string, reason: string): Promise<WalletFreeze> {
  return unwrap(await api.POST("/admin/v1/wallets/{id}/unfreeze", { params: { path: { id } }, body: { reason } }));
}

export async function searchTransactions(query: TransactionQuery): Promise<TransactionPage> {
  return unwrap(await api.GET("/admin/v1/transactions", { params: { query } }));
}

export async function getTransaction(id: string): Promise<TransactionDetail> {
  return unwrap(await api.GET("/admin/v1/transactions/{id}", { params: { path: { id } } }));
}

export async function getIntegrity(): Promise<IntegrityOverview> {
  return unwrap(await api.GET("/admin/v1/integrity"));
}

export async function runCheck(kind: IntegrityKind): Promise<CheckRun> {
  return unwrap(await api.POST("/admin/v1/integrity/checks", { body: { kind } }));
}

export type Adjustment = components["schemas"]["Adjustment"];
export type AdjustmentResult = components["schemas"]["AdjustmentResult"];
export type AdjustmentStatus = components["schemas"]["AdjustmentStatus"];
export type AdjustmentDraft = components["schemas"]["AdjustmentDraft"];
export type LedgerAccount = components["schemas"]["LedgerAccount"];
export type AuditPage = components["schemas"]["AuditPage"];
export type AuditEntry = components["schemas"]["AuditEntry"];
export type AuditQuery = NonNullable<paths["/admin/v1/audit-logs"]["get"]["parameters"]["query"]>;

export async function listAdjustments(status: AdjustmentStatus): Promise<Adjustment[]> {
  const data = await unwrap(await api.GET("/admin/v1/adjustments", { params: { query: { status } } }));
  return data.items;
}

export async function createAdjustment(body: AdjustmentDraft): Promise<AdjustmentResult> {
  return unwrap(await api.POST("/admin/v1/adjustments", { body }));
}

export async function decideAdjustment(id: string, approve: boolean, reason: string): Promise<AdjustmentResult> {
  const params = { path: { id } };
  const body = { reason };
  return unwrap(
    approve
      ? await api.POST("/admin/v1/adjustments/{id}/approve", { params, body })
      : await api.POST("/admin/v1/adjustments/{id}/reject", { params, body }),
  );
}

export async function searchAccounts(q: string): Promise<LedgerAccount[]> {
  const query = q.trim() ? { q: q.trim() } : {};
  const data = await unwrap(await api.GET("/admin/v1/accounts", { params: { query } }));
  return data.items;
}

export async function listAuditLogs(query: AuditQuery): Promise<AuditPage> {
  return unwrap(await api.GET("/admin/v1/audit-logs", { params: { query } }));
}

export type RiskFlag = components["schemas"]["RiskFlag"];
export type RiskFlagDetail = components["schemas"]["RiskFlagDetail"];
export type RiskRule = components["schemas"]["RiskRule"];
export type RiskResult = components["schemas"]["RiskResult"];
export type RiskHistoryItem = components["schemas"]["RiskHistory"];

export async function listRiskFlags(filter: {
  status: "open" | "cleared" | "confirmed";
  outcome?: "hold" | "flag";
  q?: string;
}): Promise<RiskFlag[]> {
  const query: { status: "open" | "cleared" | "confirmed"; outcome?: "hold" | "flag"; q?: string } = {
    status: filter.status,
  };
  if (filter.outcome) query.outcome = filter.outcome;
  const q = filter.q?.trim();
  if (q) query.q = q;
  const data = await unwrap(await api.GET("/admin/v1/risk/flags", { params: { query } }));
  return data.items;
}

export async function getRiskFlag(id: string): Promise<RiskFlagDetail> {
  return unwrap(await api.GET("/admin/v1/risk/flags/{id}", { params: { path: { id } } }));
}

export async function decideRiskFlag(id: string, release: boolean, reason: string): Promise<RiskResult> {
  const params = { path: { id } };
  const body = { reason };
  return unwrap(
    release
      ? await api.POST("/admin/v1/risk/flags/{id}/release", { params, body })
      : await api.POST("/admin/v1/risk/flags/{id}/reject", { params, body }),
  );
}
