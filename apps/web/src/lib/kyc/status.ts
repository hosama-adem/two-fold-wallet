export type KYCStatus = "submitted" | "approved" | "rejected";

export type OpenKYC = {
  userId: string;
  id: string;
  targetTier: 1 | 2;
  status: KYCStatus;
  createdAt: string;
};

/** What the screen should show. A tier that has already caught up is an approval. */
export function visibleKYCStatus(tier: number, open: OpenKYC | null): "form" | KYCStatus {
  if (!open || open.status === "rejected") return open?.status === "rejected" ? "rejected" : "form";
  if (open.status === "approved" || tier >= open.targetTier) return "approved";
  return "submitted";
}
