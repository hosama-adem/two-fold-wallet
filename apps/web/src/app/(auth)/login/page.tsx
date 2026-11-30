"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useForm } from "react-hook-form";

import { loginRequest, useAuth } from "@/components/auth/auth-provider";
import { AuthCard } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, mapProblemToFields } from "@/lib/api/problem";
import { readSignupPhone, stashSignupPhone } from "@/lib/auth/flow";
import { loginSchema, type LoginValues } from "@/lib/auth/schemas";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { setSession } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const next = params.get("next") || "/";

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      phone: params.get("phone") || readSignupPhone() || "+251",
      password: "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const tokens = await loginRequest(values.phone, values.password);
      setSession(tokens.access_token);
      stashSignupPhone(values.phone);
      router.push(next);
    } catch (err) {
      if (err instanceof ApiError) {
        const mapped = mapProblemToFields(err.problem);
        if (mapped.fields) {
          for (const [key, message] of Object.entries(mapped.fields)) {
            setError(key as keyof LoginValues, { message });
          }
        }
        setFormError(mapped.form ?? err.message);
        return;
      }
      setFormError("Could not log in.");
    }
  });

  return (
    <AuthCard title="Welcome back" description="Use the phone and password from sign-up.">
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="phone">Phone</Label>
          <Input id="phone" inputMode="tel" autoComplete="tel" {...register("phone")} />
          {errors.phone ? <p className="text-caption text-danger">{errors.phone.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="current-password" {...register("password")} />
          {errors.password ? (
            <p className="text-caption text-danger">{errors.password.message}</p>
          ) : null}
        </div>
        {formError ? <p className="text-caption text-danger">{formError}</p> : null}
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Signing in…" : "Log in"}
        </Button>
      </form>
      <p className="text-caption text-ink-muted">
        New here?{" "}
        <Link href="/welcome" className="font-semibold text-highland">
          Create an account
        </Link>
      </p>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="text-body text-ink-muted">Loading…</p>}>
      <LoginForm />
    </Suspense>
  );
}
