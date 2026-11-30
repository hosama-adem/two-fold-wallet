"use client";

import { useRef } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type OtpInputProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  length?: number;
  "aria-invalid"?: boolean;
  id?: string;
};

export function OtpInput({
  value,
  onChange,
  disabled,
  length = 6,
  id = "otp",
  "aria-invalid": ariaInvalid,
}: OtpInputProps) {
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  function setDigit(index: number, char: string) {
    const next = digits.slice();
    next[index] = char;
    onChange(next.join("").slice(0, length));
  }

  function handlePaste(raw: string) {
    const cleaned = raw.replace(/\D/g, "").slice(0, length);
    if (!cleaned) return;
    onChange(cleaned);
    const focusAt = Math.min(cleaned.length, length - 1);
    refs.current[focusAt]?.focus();
  }

  return (
    <div className="flex justify-between gap-2" role="group" aria-label="One-time passcode">
      {digits.map((digit, index) => (
        <Input
          key={index}
          id={index === 0 ? id : undefined}
          ref={(el) => {
            refs.current[index] = el;
          }}
          inputMode="numeric"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={1}
          disabled={disabled}
          aria-invalid={ariaInvalid}
          aria-label={`Digit ${index + 1}`}
          className={cn(
            "h-12 w-11 px-0 text-center font-mono text-lg tracking-widest",
            ariaInvalid && "border-danger",
          )}
          value={digit}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "");
            if (v.length > 1) {
              handlePaste(v);
              return;
            }
            setDigit(index, v);
            if (v && index < length - 1) {
              refs.current[index + 1]?.focus();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[index] && index > 0) {
              refs.current[index - 1]?.focus();
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            handlePaste(e.clipboardData.getData("text"));
          }}
        />
      ))}
    </div>
  );
}
