const PHONE_KEY = "twofold.signup.phone";
const PASSWORD_KEY = "twofold.signup.password";

/** Short-lived signup handoff in sessionStorage (never localStorage). */
export function stashSignupPhone(phone: string) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(PHONE_KEY, phone);
}

export function readSignupPhone(): string {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(PHONE_KEY) ?? "";
}

/** Kept only long enough to set the first PIN after login. Cleared after. */
export function stashSignupPassword(password: string) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(PASSWORD_KEY, password);
}

export function readSignupPassword(): string {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(PASSWORD_KEY) ?? "";
}

export function clearSignupSecrets() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(PASSWORD_KEY);
}

export function clearSignupFlow() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(PHONE_KEY);
  sessionStorage.removeItem(PASSWORD_KEY);
}
