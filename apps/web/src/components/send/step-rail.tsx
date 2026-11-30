import { cn } from "@/lib/utils";
import type { SendStep } from "@/lib/send/query";

const STEPS: { id: SendStep; label: string }[] = [
  { id: "recipient", label: "Who" },
  { id: "amount", label: "Amount" },
  { id: "review", label: "Review" },
  { id: "pin", label: "PIN" },
];

export function StepRail({ step }: { step: SendStep }) {
  const current = Math.max(
    0,
    STEPS.findIndex((item) => item.id === (step === "done" ? "pin" : step)),
  );

  return (
    <ol aria-label="Send progress" className="grid grid-cols-4 gap-2">
      {STEPS.map((item, index) => {
        const state = index < current ? "done" : index === current ? "current" : "upcoming";
        return (
          <li key={item.id} className="space-y-1.5">
            <span
              className={cn(
                "block h-1 rounded-full",
                state === "upcoming" ? "bg-line" : "bg-highland",
                state === "current" && "bg-copper",
              )}
              aria-hidden
            />
            <span
              className={cn(
                "block text-caption",
                state === "current" ? "font-semibold text-ink" : "text-ink-muted",
              )}
              aria-current={state === "current" ? "step" : undefined}
            >
              {item.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
