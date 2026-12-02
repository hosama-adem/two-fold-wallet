export type PinStep = "current" | "next" | "confirm";

/** A refresh drops the digits, so a later step in the URL falls back to the start. */
export function resolvePinStep(
  raw: string | null,
  currentLength: number,
  nextLength: number,
): PinStep {
  if (raw === "confirm" && currentLength === 4 && nextLength === 4) return "confirm";
  if ((raw === "next" || raw === "confirm") && currentLength === 4) return "next";
  return "current";
}

export function pinStepPrompt(step: PinStep): string {
  switch (step) {
    case "current":
      return "Enter your current PIN.";
    case "next":
      return "Choose a new PIN.";
    case "confirm":
      return "Enter the new PIN again.";
  }
}

export function pinStepKeypadLabel(step: PinStep): string {
  switch (step) {
    case "current":
      return "Current PIN";
    case "next":
      return "New PIN";
    case "confirm":
      return "Confirm new PIN";
  }
}
