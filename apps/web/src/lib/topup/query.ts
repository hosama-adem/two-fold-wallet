import { isAmountDigits } from "@/lib/send/amount";

export const TOPUP_PROVIDERS = ["telebirr", "chapa", "simulator"] as const;
export type TopUpProvider = (typeof TOPUP_PROVIDERS)[number];

export const TOPUP_STEPS = ["provider", "amount", "confirm", "checkout", "status"] as const;
export type TopUpStep = (typeof TOPUP_STEPS)[number];

export type TopUpDraft = {
  step: TopUpStep;
  provider: TopUpProvider | "";
  amount: string;
  id: string;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function providerLabel(provider: string): string {
  switch (provider) {
    case "telebirr":
      return "Telebirr";
    case "chapa":
      return "Chapa";
    case "simulator":
      return "Simulator";
    default:
      return provider || "Provider";
  }
}

function parseProvider(raw: string | null): TopUpProvider | "" {
  if (raw && (TOPUP_PROVIDERS as readonly string[]).includes(raw)) {
    return raw as TopUpProvider;
  }
  return "";
}

function parseStep(raw: string | null): TopUpStep {
  if (raw && (TOPUP_STEPS as readonly string[]).includes(raw)) {
    return raw as TopUpStep;
  }
  return "provider";
}

function parseAmount(raw: string | null): string {
  if (!raw || !isAmountDigits(raw)) return "";
  return raw.replace(/^0+/, "");
}

function parseId(raw: string | null): string {
  const id = (raw ?? "").trim();
  return UUID.test(id) ? id : "";
}

export function parseTopUpSearch(input: string | URLSearchParams): TopUpDraft {
  const params =
    typeof input === "string"
      ? new URLSearchParams(input.startsWith("?") ? input.slice(1) : input)
      : input;
  return {
    step: parseStep(params.get("step")),
    provider: parseProvider(params.get("provider")),
    amount: parseAmount(params.get("amount")),
    id: parseId(params.get("id")),
  };
}

export function buildTopUpHref(patch: Partial<TopUpDraft>, base?: TopUpDraft): string {
  const draft: TopUpDraft = {
    step: patch.step ?? base?.step ?? "provider",
    provider: patch.provider ?? base?.provider ?? "",
    amount: parseAmount(patch.amount ?? base?.amount ?? ""),
    id: parseId(patch.id ?? base?.id ?? ""),
  };

  const params = new URLSearchParams();
  if (draft.step !== "provider") params.set("step", draft.step);
  if (draft.provider) params.set("provider", draft.provider);
  if (draft.amount) params.set("amount", draft.amount);
  if (draft.id && (draft.step === "checkout" || draft.step === "status")) {
    params.set("id", draft.id);
  }

  const qs = params.toString();
  return qs ? `/top-up?${qs}` : "/top-up";
}

export function resolveTopUpStep(draft: TopUpDraft): TopUpStep {
  if (draft.step === "provider") return "provider";
  if (!draft.provider) return "provider";
  if (draft.step === "amount") return "amount";
  if (!draft.amount) return "amount";
  if (draft.step === "confirm") return "confirm";
  if (draft.step === "checkout" || draft.step === "status") {
    return draft.id ? draft.step : "confirm";
  }
  return "provider";
}

export function previousTopUpStep(step: TopUpStep): TopUpStep | null {
  const order: TopUpStep[] = ["provider", "amount", "confirm"];
  const index = order.indexOf(step);
  if (index <= 0) return null;
  if (step === "checkout" || step === "status") return null;
  return order[index - 1] ?? null;
}
