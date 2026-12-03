/** Keeps digits only, at most six: what an authenticator shows. */
export function sanitizeCode(input: string): string {
  return input.replace(/\D/g, "").slice(0, 6);
}

export function isCompleteCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

/** Groups a base32 secret in fours so it can be typed without losing place. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, "").match(/.{1,4}/g)?.join(" ") ?? "";
}

/** Seconds left in the current 30-second TOTP window. */
export function secondsLeftInStep(nowMs: number): number {
  return 30 - (Math.floor(nowMs / 1000) % 30);
}
