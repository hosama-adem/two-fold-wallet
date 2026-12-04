import { isAmountDigits } from "@/lib/send/amount";

/** Recipient → amount → review → PIN → done. The URL is the step. */
export const SEND_STEPS = ["recipient", "amount", "review", "pin", "done"] as const;

export type SendStep = (typeof SEND_STEPS)[number];

export type SendDraft = {
  step: SendStep;
  /** Phone or @handle the user searched. */
  q: string;
  /** Minor-unit digits from the keypad. Empty means zero. */
  amount: string;
  note: string;
  /** Receipt reference after the server records the transfer. */
  ref: string;
  /** True when the payment is reserved and waiting on a person. */
  review: boolean;
};

const NOTE_MAX = 140;
const REF = /^TF-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export function sanitizeNote(raw: string): string {
  return raw.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, NOTE_MAX);
}

function clamp(raw: string, max: number): string {
  return raw.trim().slice(0, max);
}

function parseStep(raw: string | null): SendStep {
  if (raw && (SEND_STEPS as readonly string[]).includes(raw)) {
    return raw as SendStep;
  }
  return "recipient";
}

function parseAmountDigits(raw: string | null): string {
  if (!raw || !isAmountDigits(raw)) return "";
  return raw.replace(/^0+/, "");
}

function parseRef(raw: string | null): string {
  const ref = (raw ?? "").trim().toUpperCase();
  return REF.test(ref) ? ref : "";
}

export function parseSendSearch(input: string | URLSearchParams): SendDraft {
  const params = typeof input === "string" ? new URLSearchParams(input.startsWith("?") ? input.slice(1) : input) : input;
  return {
    step: parseStep(params.get("step")),
    q: clamp(params.get("q") ?? "", 32),
    amount: parseAmountDigits(params.get("amount")),
    note: sanitizeNote(params.get("note") ?? ""),
    ref: parseRef(params.get("ref")),
    review: params.get("review") === "1",
  };
}

export function buildSendHref(
  patch: Partial<SendDraft>,
  base?: SendDraft,
): string {
  const draft: SendDraft = {
    step: patch.step ?? base?.step ?? "recipient",
    q: clamp(patch.q ?? base?.q ?? "", 32),
    amount: parseAmountDigits(patch.amount ?? base?.amount ?? ""),
    note: sanitizeNote(patch.note ?? base?.note ?? ""),
    ref: parseRef(patch.ref ?? base?.ref ?? ""),
    review: patch.review ?? base?.review ?? false,
  };

  const params = new URLSearchParams();
  if (draft.step !== "recipient") params.set("step", draft.step);
  if (draft.q) params.set("q", draft.q);
  if (draft.amount) params.set("amount", draft.amount);
  if (draft.note) params.set("note", draft.note);
  if (draft.ref && draft.step === "done") params.set("ref", draft.ref);
  if (draft.review && draft.step === "done") params.set("review", "1");

  const qs = params.toString();
  return qs ? `/send?${qs}` : "/send";
}

export function previousStep(step: SendStep): SendStep | null {
  const index = SEND_STEPS.indexOf(step);
  if (index <= 0) return null;
  // Done goes back to review: the PIN step already submitted.
  if (step === "done") return "review";
  return SEND_STEPS[index - 1] ?? null;
}

/** Drop a step the URL cannot support yet (no recipient, no amount, no receipt). */
export function resolveStep(draft: SendDraft): SendStep {
  if (draft.step === "done") return draft.ref ? "done" : "recipient";
  if (draft.step === "recipient") return "recipient";
  if (!draft.q) return "recipient";
  if (draft.step === "amount") return "amount";
  if (!draft.amount) return "amount";
  return draft.step;
}
