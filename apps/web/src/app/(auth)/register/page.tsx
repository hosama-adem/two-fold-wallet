"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { AuthCard } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, assertOk } from "@/lib/api/client";
import { ApiError, mapProblemToFields } from "@/lib/api/problem";
import { stashSignupPassword, stashSignupPhone } from "@/lib/auth/flow";
import { registerSchema, type RegisterValues } from "@/lib/auth/schemas";
import { publishedDemoOTP } from "@/lib/demo";

export default function RegisterPage() {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { phone: "+251", password: "", display_name: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await assertOk(
        await api.POST("/v1/auth/register", {
          body: {
            phone: values.phone,
            password: values.password,
            display_name: values.display_name,
          },
        }),
      );
      stashSignupPhone(values.phone);
      stashSignupPassword(values.password);
      router.push(`/verify?phone=${encodeURIComponent(values.phone)}`);
    } catch (err) {
      if (err instanceof ApiError) {
        const mapped = mapProblemToFields(err.problem);
        if (mapped.fields) {
          for (const [key, message] of Object.entries(mapped.fields)) {
            setError(key as keyof RegisterValues, { message });
          }
        }
        setFormError(mapped.form ?? err.message);
        return;
      }
      setFormError("Could not start sign-up.");
    }
  });

  const demoCode = publishedDemoOTP();
  return (
    <AuthCard
      title="Create your account"
      description={
        demoCode
          ? `The demo code is ${demoCode}. No SMS is sent. Verifying opens a wallet with a simulated balance.`
          : "We will text a 6-digit code. No wallet opens until the phone is verified."
      }
    >
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="display_name">Display name</Label>
          <Input id="display_name" autoComplete="name" {...register("display_name")} />
          {errors.display_name ? (
            <p className="text-caption text-danger">{errors.display_name.message}</p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="phone">Phone</Label>
          <Input id="phone" inputMode="tel" autoComplete="tel" {...register("phone")} />
          {errors.phone ? <p className="text-caption text-danger">{errors.phone.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="new-password" {...register("password")} />
          {errors.password ? (
            <p className="text-caption text-danger">{errors.password.message}</p>
          ) : null}
        </div>
        {formError ? <p className="text-caption text-danger">{formError}</p> : null}
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Sending code…" : "Continue"}
        </Button>
      </form>
      <p className="text-caption text-ink-muted">
        Already registered?{" "}
        <Link href="/login" className="font-semibold text-highland">
          Log in
        </Link>
      </p>
    </AuthCard>
  );
}
