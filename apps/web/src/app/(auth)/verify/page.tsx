"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { loginRequest, useAuth } from "@/components/auth/auth-provider";
import { AuthCard } from "@/components/auth/auth-card";
import { OtpInput } from "@/components/auth/otp-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, assertOk } from "@/lib/api/client";
import { ApiError, mapProblemToFields } from "@/lib/api/problem";
import { readSignupPassword, readSignupPhone, stashSignupPhone } from "@/lib/auth/flow";
import { verifySchema, type VerifyValues } from "@/lib/auth/schemas";
import { publishedDemoOTP } from "@/lib/demo";

const RESEND_SECONDS = 60;

function VerifyForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { setSession } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(RESEND_SECONDS);
  const [resending, setResending] = useState(false);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<VerifyValues>({
    resolver: zodResolver(verifySchema),
    defaultValues: {
      phone: params.get("phone") || readSignupPhone() || "+251",
      code: "",
    },
  });

  const phone = watch("phone");
  const demoCode = publishedDemoOTP();

  useEffect(() => {
    if (phone) stashSignupPhone(phone);
  }, [phone]);

  useEffect(() => {
    if (seconds <= 0) return;
    const id = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [seconds]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await assertOk(
        await api.POST("/v1/auth/verify-phone", {
          body: { phone: values.phone, code: values.code },
        }),
      );
      stashSignupPhone(values.phone);

      // Finish sign-up: log in with the password stashed at register, then set PIN.
      const password = readSignupPassword();
      if (password) {
        const tokens = await loginRequest(values.phone, password);
        setSession(tokens.access_token);
        router.push("/pin");
        return;
      }
      router.push(`/login?phone=${encodeURIComponent(values.phone)}&next=/pin`);
    } catch (err) {
      if (err instanceof ApiError) {
        const mapped = mapProblemToFields(err.problem);
        if (mapped.fields?.code) setError("code", { message: mapped.fields.code });
        if (mapped.fields?.phone) setError("phone", { message: mapped.fields.phone });
        setFormError(mapped.form ?? err.message);
        return;
      }
      setFormError("Could not verify that code.");
    }
  });

  async function onResend() {
    if (seconds > 0 || resending) return;
    setResending(true);
    setFormError(null);
    try {
      await assertOk(await api.POST("/v1/auth/resend-otp", { body: { phone } }));
      setSeconds(RESEND_SECONDS);
      setValue("code", "");
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError("Could not resend the code.");
      }
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthCard
      title="Enter the code"
      description={
        demoCode
          ? "Every visitor uses the same code. It only works while this host is in demo mode."
          : "Check the API logs for the OTP in local dev (SMS is logged, not sent)."
      }
    >
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="phone">Phone</Label>
          <Input id="phone" inputMode="tel" autoComplete="tel" {...register("phone")} />
          {errors.phone ? <p className="text-caption text-danger">{errors.phone.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="otp">6-digit code</Label>
          <Controller
            control={control}
            name="code"
            render={({ field }) => (
              <OtpInput
                id="otp"
                value={field.value}
                onChange={field.onChange}
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.code)}
              />
            )}
          />
          {errors.code ? <p className="text-caption text-danger">{errors.code.message}</p> : null}
          {demoCode ? (
            <button
              type="button"
              className="font-mono text-caption font-medium text-highland"
              onClick={() => setValue("code", demoCode, { shouldValidate: true })}
            >
              Use {demoCode}
            </button>
          ) : null}
        </div>
        {formError ? <p className="text-caption text-danger">{formError}</p> : null}
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Verifying…" : "Verify phone"}
        </Button>
      </form>
      <div className="flex items-center justify-between text-caption text-ink-muted">
        <button
          type="button"
          className="font-semibold text-highland disabled:text-ink-muted"
          disabled={seconds > 0 || resending}
          onClick={() => void onResend()}
        >
          {seconds > 0 ? `Resend in ${seconds}s` : resending ? "Sending…" : "Resend code"}
        </button>
        <Link href="/register" className="font-semibold text-highland">
          Edit phone
        </Link>
      </div>
    </AuthCard>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<p className="text-body text-ink-muted">Loading…</p>}>
      <VerifyForm />
    </Suspense>
  );
}
