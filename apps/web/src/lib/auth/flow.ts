const PHONE_KEY = "twofold.signup.phone";

// The password crosses register → verify → PIN in memory only. sessionStorage
// would keep it for the life of the tab, which is browser storage of a secret
// (ASVS 8.2.2). A reload drops it; verify already sends the user to login.
let signupPassword = "";

/** Phone is not a secret. It also rides in the verify URL. */
export function stashSignupPhone(phone: string) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(PHONE_KEY, phone);
}

export function readSignupPhone(): string {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(PHONE_KEY) ?? "";
}

/** Kept only long enough to finish sign-up. Cleared after the PIN is set. */
export function stashSignupPassword(password: string) {
  signupPassword = password;
}

export function readSignupPassword(): string {
  return signupPassword;
}

export function clearSignupSecrets() {
  signupPassword = "";
}

export function clearSignupFlow() {
  signupPassword = "";
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(PHONE_KEY);
}
