import { isAmountDigits } from "@/lib/send/amount";
import { sanitizeNote } from "@/lib/send/query";

/** Who pays → amount → note → confirm → sent. The URL is the step. */
export const ASK_STEPS = ["payer", "amount", "note", "confirm", "done"] as const;

export type AskStep = (typeof ASK_STEPS)[number];

export type AskDraft = {
  step: AskStep;
  /** Phone or @handle of the person who should pay. */
  q: string;
  /** Minor-unit digits from the keypad. Empty means zero. */
  amount: string;
  note: string;
  /** Server id once the request exists. */
  id: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^TF-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export const REQUEST_BOXES = ["incoming", "outgoing"] as const;
export type RequestBox = (typeof REQUEST_BOXES)[number];

export const PAY_STEPS = ["view", "pin", "done"] as const;
export type PayStep = (typeof PAY_STEPS)[number];

export type PayQuery = {
  box: RequestBox;
  step: PayStep;
  ref: string;
  /** True when paying the request reserved the money for a person to finish. */
  review: boolean;
};

function clamp(raw: string, max: number): string {
  return raw.trim().slice(0, max);
}

function paramsOf(input: string | URLSearchParams): URLSearchParams {
  if (typeof input !== "string") return input;
  return new URLSearchParams(input.startsWith("?") ? input.slice(1) : input);
}

function parseAskStep(raw: string | null): AskStep {
  if (raw && (ASK_STEPS as readonly string[]).includes(raw)) return raw as AskStep;
  return "payer";
}

function parseAmountDigits(raw: string | null): string {
  if (!raw || !isAmountDigits(raw)) return "";
  return raw.replace(/^0+/, "");
}

function parseId(raw: string | null): string {
  const id = (raw ?? "").trim().toLowerCase();
  return UUID.test(id) ? id : "";
}

function parseRef(raw: string | null): string {
  const ref = (raw ?? "").trim().toUpperCase();
  return REF.test(ref) ? ref : "";
}

export function parseAskSearch(input: string | URLSearchParams): AskDraft {
  const params = paramsOf(input);
  const step = parseAskStep(params.get("step"));
  return {
    step,
    q: clamp(params.get("q") ?? "", 32),
    amount: parseAmountDigits(params.get("amount")),
    note: sanitizeNote(params.get("note") ?? ""),
    id: step === "done" ? parseId(params.get("id")) : "",
  };
}

export function buildAskHref(patch: Partial<AskDraft>, base?: AskDraft): string {
  const draft: AskDraft = {
    step: patch.step ?? base?.step ?? "payer",
    q: clamp(patch.q ?? base?.q ?? "", 32),
    amount: parseAmountDigits(patch.amount ?? base?.amount ?? ""),
    note: sanitizeNote(patch.note ?? base?.note ?? ""),
    id: parseId(patch.id ?? base?.id ?? ""),
  };

  const params = new URLSearchParams();
  if (draft.step !== "payer") params.set("step", draft.step);
  if (draft.q) params.set("q", draft.q);
  if (draft.amount) params.set("amount", draft.amount);
  if (draft.note) params.set("note", draft.note);
  if (draft.id && draft.step === "done") params.set("id", draft.id);

  const qs = params.toString();
  return qs ? `/request?${qs}` : "/request";
}

export function previousAskStep(step: AskStep): AskStep | null {
  if (step === "done") return null;
  const index = ASK_STEPS.indexOf(step);
  if (index <= 0) return null;
  return ASK_STEPS[index - 1] ?? null;
}

/** Drop a step the URL cannot support yet (no payer, no amount, no created id). */
export function resolveAskStep(draft: AskDraft): AskStep {
  if (draft.step === "done") return draft.id ? "done" : "payer";
  if (draft.step === "payer") return "payer";
  if (!draft.q) return "payer";
  if (draft.step === "amount") return "amount";
  if (!draft.amount) return "amount";
  return draft.step;
}

export function parseRequestBox(raw: string | null): RequestBox {
  return raw === "outgoing" ? "outgoing" : "incoming";
}

export function buildRequestsHref(box: RequestBox): string {
  return box === "outgoing" ? "/requests?box=outgoing" : "/requests";
}

export function parsePaySearch(input: string | URLSearchParams): PayQuery {
  const params = paramsOf(input);
  const stepRaw = params.get("step");
  const step: PayStep =
    stepRaw && (PAY_STEPS as readonly string[]).includes(stepRaw) ? (stepRaw as PayStep) : "view";
  return {
    box: parseRequestBox(params.get("box")),
    step,
    ref: parseRef(params.get("ref")),
    review: params.get("review") === "1",
  };
}

export function buildPayHref(id: string, patch: Partial<PayQuery> = {}, base?: PayQuery): string {
  const query: PayQuery = {
    box: patch.box ?? base?.box ?? "incoming",
    step: patch.step ?? base?.step ?? "view",
    ref: parseRef(patch.ref ?? base?.ref ?? ""),
    review: patch.review ?? base?.review ?? false,
  };
  const params = new URLSearchParams();
  params.set("box", query.box);
  if (query.step !== "view") params.set("step", query.step);
  if (query.ref && query.step === "done") params.set("ref", query.ref);
  if (query.review && query.step === "done") params.set("review", "1");
  return `/requests/${encodeURIComponent(id)}?${params.toString()}`;
}

/** Done without a receipt reference is just the request. */
export function resolvePayStep(query: PayQuery, status: string): PayStep {
  if (query.step === "done") return query.ref && status === "paid" ? "done" : "view";
  if (query.step === "pin" && status !== "pending") return "view";
  return query.step;
}
