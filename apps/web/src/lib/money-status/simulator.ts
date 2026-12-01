/**
 * Provider-simulator amount suffixes, shared by the amount hint and the
 * Playwright ledger. The last two minor digits are the cents:
 *   .13 decline · .77 delay, then succeed · .99 stay pending
 */

export type SimulatorFate = "decline" | "delay" | "silent" | "clear";

export function simulatorFate(amountMinor: number): SimulatorFate {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) return "clear";
  switch (amountMinor % 100) {
    case 13:
      return "decline";
    case 77:
      return "delay";
    case 99:
      return "silent";
    default:
      return "clear";
  }
}
