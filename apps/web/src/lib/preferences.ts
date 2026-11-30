/**
 * Local UI preferences (never secrets — access tokens stay in memory).
 */

export const HIDE_BALANCES_KEY = "twofold.hideBalances";

export function readHideBalances(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(HIDE_BALANCES_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeHideBalances(hidden: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(HIDE_BALANCES_KEY, hidden ? "1" : "0");
  } catch {
    // Quota / private mode — preference is best-effort.
  }
}
