import { isAmountDigits } from "@/lib/send/amount";

export const CASHOUT_STEPS = ["destination", "amount", "review", "pin", "status"] as const;
export type CashOutStep = (typeof CASHOUT_STEPS)[number];

export type CashOutDraft = {
  step: CashOutStep;
  destinationId: string;
  amount: string;
  id: string;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseStep(raw: string | null): CashOutStep {
  if (raw && (CASHOUT_STEPS as readonly string[]).includes(raw)) {
    return raw as CashOutStep;
  }
  return "destination";
}

function parseAmount(raw: string | null): string {
  if (!raw || !isAmountDigits(raw)) return "";
  return raw.replace(/^0+/, "");
}

function parseUuid(raw: string | null): string {
  const id = (raw ?? "").trim();
  return UUID.test(id) ? id : "";
}

export function parseCashOutSearch(input: string | URLSearchParams): CashOutDraft {
  const params =
    typeof input === "string"
      ? new URLSearchParams(input.startsWith("?") ? input.slice(1) : input)
      : input;
  return {
    step: parseStep(params.get("step")),
    destinationId: parseUuid(params.get("destination")),
    amount: parseAmount(params.get("amount")),
    id: parseUuid(params.get("id")),
  };
}

export function buildCashOutHref(patch: Partial<CashOutDraft>, base?: CashOutDraft): string {
  const draft: CashOutDraft = {
    step: patch.step ?? base?.step ?? "destination",
    destinationId: parseUuid(patch.destinationId ?? base?.destinationId ?? ""),
    amount: parseAmount(patch.amount ?? base?.amount ?? ""),
    id: parseUuid(patch.id ?? base?.id ?? ""),
  };

  const params = new URLSearchParams();
  if (draft.step !== "destination") params.set("step", draft.step);
  if (draft.destinationId) params.set("destination", draft.destinationId);
  if (draft.amount) params.set("amount", draft.amount);
  if (draft.id && draft.step === "status") params.set("id", draft.id);

  const qs = params.toString();
  return qs ? `/cash-out?${qs}` : "/cash-out";
}

export function resolveCashOutStep(draft: CashOutDraft): CashOutStep {
  if (draft.step === "destination") return "destination";
  if (!draft.destinationId) return "destination";
  if (draft.step === "amount") return "amount";
  if (!draft.amount) return "amount";
  if (draft.step === "review" || draft.step === "pin") return draft.step;
  if (draft.step === "status") return draft.id ? "status" : "review";
  return "destination";
}

export function previousCashOutStep(step: CashOutStep): CashOutStep | null {
  const order: CashOutStep[] = ["destination", "amount", "review", "pin"];
  const index = order.indexOf(step);
  if (index <= 0) return null;
  if (step === "status") return null;
  return order[index - 1] ?? null;
}
