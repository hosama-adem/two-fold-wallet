import { z } from "zod";

export const phoneSchema = z
  .string()
  .trim()
  .min(1, "Phone is required.")
  .regex(/^\+?[0-9]{9,15}$/, "Use an international phone like +251911000001.");

export const registerSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(8, "Password must be at least 8 characters."),
  display_name: z.string().trim().min(2, "Enter your display name."),
});

export const loginSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(1, "Password is required."),
});

export const verifySchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^[0-9]{6}$/, "Enter the 6-digit code."),
});

export const setPinSchema = z.object({
  password: z.string().min(1, "Password is required to set your PIN."),
  pin: z.string().regex(/^[0-9]{4}$/, "PIN must be exactly 4 digits."),
  confirm_pin: z.string().regex(/^[0-9]{4}$/, "Confirm your 4-digit PIN."),
}).refine((v) => v.pin === v.confirm_pin, {
  message: "PINs do not match.",
  path: ["confirm_pin"],
});

export type RegisterValues = z.infer<typeof registerSchema>;
export type LoginValues = z.infer<typeof loginSchema>;
export type VerifyValues = z.infer<typeof verifySchema>;
export type SetPinValues = z.infer<typeof setPinSchema>;
