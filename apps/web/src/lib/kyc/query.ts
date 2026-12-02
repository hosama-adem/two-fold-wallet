export const KYC_STEPS = ["tier", "details", "papers", "sent"] as const;

export type KYCStep = (typeof KYC_STEPS)[number];

export type KYCDraft = {
  step: KYCStep;
  target: 1 | 2 | null;
};

function parseStep(raw: string | null): KYCStep {
  if (raw && (KYC_STEPS as readonly string[]).includes(raw)) return raw as KYCStep;
  return "tier";
}

function parseTarget(raw: string | null): 1 | 2 | null {
  if (raw === "1") return 1;
  if (raw === "2") return 2;
  return null;
}

function paramsOf(input: string | URLSearchParams): URLSearchParams {
  if (typeof input !== "string") return input;
  return new URLSearchParams(input.startsWith("?") ? input.slice(1) : input);
}

export function parseKYCSearch(input: string | URLSearchParams): KYCDraft {
  const params = paramsOf(input);
  return {
    step: parseStep(params.get("step")),
    target: parseTarget(params.get("target")),
  };
}

export function buildKYCHref(patch: Partial<KYCDraft>, base?: KYCDraft): string {
  const draft: KYCDraft = {
    step: patch.step ?? base?.step ?? "tier",
    target: patch.target === undefined ? (base?.target ?? null) : patch.target,
  };
  const params = new URLSearchParams();
  if (draft.step !== "tier") params.set("step", draft.step);
  if (draft.target) params.set("target", String(draft.target));
  const qs = params.toString();
  return qs ? `/kyc?${qs}` : "/kyc";
}

export function previousKYCStep(step: KYCStep): KYCStep | null {
  if (step === "sent") return null;
  const index = KYC_STEPS.indexOf(step);
  if (index <= 0) return null;
  return KYC_STEPS[index - 1] ?? null;
}

/** Details and papers need a target. Sent is only reached after a submission. */
export function resolveKYCStep(draft: KYCDraft, hasSubmission: boolean): KYCStep {
  if (draft.step === "sent") return hasSubmission ? "sent" : "tier";
  if (draft.step === "tier") return "tier";
  if (!draft.target) return "tier";
  return draft.step;
}
