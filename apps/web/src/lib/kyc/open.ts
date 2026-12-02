import type { OpenKYC } from "@/lib/kyc/status";

const KEY = "twofold.kyc.open.v1";

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readOpenKYC(userId: string): OpenKYC | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OpenKYC;
    if (!parsed || parsed.userId !== userId) return null;
    if (parsed.targetTier !== 1 && parsed.targetTier !== 2) return null;
    if (parsed.status !== "submitted" && parsed.status !== "approved" && parsed.status !== "rejected") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeOpenKYC(value: OpenKYC): void {
  storage()?.setItem(KEY, JSON.stringify(value));
}

export function clearOpenKYC(): void {
  storage()?.removeItem(KEY);
}
