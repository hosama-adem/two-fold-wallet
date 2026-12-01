"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { AuthCard } from "@/components/auth/auth-card";
import { useSessionGate } from "@/components/money-status/auth-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, assertOk } from "@/lib/api/client";
import { ApiError, mapProblemToFields } from "@/lib/api/problem";
import { clearSignupSecrets, readSignupPassword } from "@/lib/auth/flow";
import { setPinSchema, type SetPinValues } from "@/lib/auth/schemas";

export default function SetPinPage() {
  const router = useRouter();
  const { ready, isAuthenticated } = useSessionGate();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SetPinValues>({
    resolver: zodResolver(setPinSchema),
    defaultValues: { password: "", pin: "", confirm_pin: "" },
  });

  useEffect(() => {
    if (!ready) return;
    if (!isAuthenticated) {
      router.replace("/login?next=/pin");
      return;
    }
    const pw = readSignupPassword();
    if (pw) setValue("password", pw);
  }, [ready, isAuthenticated, router, setValue]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await assertOk(
        await api.PUT("/v1/me/pin", {
          body: { password: values.password, pin: values.pin },
        }),
      );
      clearSignupSecrets();
      router.push("/");
    } catch (err) {
      if (err instanceof ApiError) {
        const mapped = mapProblemToFields(err.problem);
        if (mapped.fields) {
          for (const [key, message] of Object.entries(mapped.fields)) {
            setError(key as keyof SetPinValues, { message });
          }
        }
        setFormError(mapped.form ?? err.message);
        return;
      }
      setFormError("Could not set your PIN.");
    }
  });

  if (!ready) {
    return <p className="text-body text-ink-muted">Loading…</p>;
  }

  if (!isAuthenticated) {
    return <p className="text-body text-ink-muted">Sending you to sign in…</p>;
  }

  return (
    <AuthCard
      title="Set a transaction PIN"
      description="Four digits. You will need this to send money — not for login."
    >
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="password">Account password</Label>
          <Input id="password" type="password" autoComplete="current-password" {...register("password")} />
          {errors.password ? (
            <p className="text-caption text-danger">{errors.password.message}</p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pin">New PIN</Label>
          <Input
            id="pin"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={4}
            className="font-mono tracking-[0.3em]"
            {...register("pin")}
          />
          {errors.pin ? <p className="text-caption text-danger">{errors.pin.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm_pin">Confirm PIN</Label>
          <Input
            id="confirm_pin"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={4}
            className="font-mono tracking-[0.3em]"
            {...register("confirm_pin")}
          />
          {errors.confirm_pin ? (
            <p className="text-caption text-danger">{errors.confirm_pin.message}</p>
          ) : null}
        </div>
        {formError ? <p className="text-caption text-danger">{formError}</p> : null}
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Save PIN"}
        </Button>
      </form>
    </AuthCard>
  );
}
