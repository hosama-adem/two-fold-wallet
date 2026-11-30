"use client";

import { Delete } from "lucide-react";

import { cn } from "@/lib/utils";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"] as const;

type KeypadProps = {
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  disabled?: boolean;
  label: string;
};

export function Keypad({ onDigit, onBackspace, disabled, label }: KeypadProps) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-3 gap-2">
      {KEYS.map((key) => {
        if (key === "") {
          return <span key="spacer" aria-hidden />;
        }
        if (key === "back") {
          return (
            <button
              key="back"
              type="button"
              className={keyClass}
              onClick={onBackspace}
              disabled={disabled}
              aria-label="Delete last digit"
            >
              <Delete className="h-5 w-5" aria-hidden />
            </button>
          );
        }
        return (
          <button
            key={key}
            type="button"
            className={cn(keyClass, "font-mono text-title")}
            onClick={() => onDigit(key)}
            disabled={disabled}
          >
            {key}
          </button>
        );
      })}
    </div>
  );
}

const keyClass =
  "flex h-14 items-center justify-center rounded-xl border border-line bg-surface text-ink transition-colors hover:bg-muted active:bg-line disabled:pointer-events-none disabled:opacity-40";
