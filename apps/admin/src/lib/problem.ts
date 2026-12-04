export type Problem = {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  request_id?: string;
  locked_until?: string | null;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: Problem;

  constructor(status: number, problem: Problem) {
    super(problem.detail || problem.title || "Request failed");
    this.name = "ApiError";
    this.status = status;
    this.code = problem.code ?? "unknown";
    this.problem = problem;
  }
}

/** Where a failed sign-in step should send the person next. */
export type Recovery = "retry" | "restart";

/** Plain words for console problems. The API detail is the fallback. */
export function describeProblem(err: unknown): { message: string; recovery: Recovery } {
  if (!(err instanceof ApiError)) {
    return { message: "The console could not reach Twofold. Check your connection and try again.", recovery: "retry" };
  }
  switch (err.code) {
    case "invalid_credentials":
      return { message: "That email and password do not match a staff account.", recovery: "retry" };
    case "invalid_totp":
      return {
        message: "That code did not match. Wait for the next code in your authenticator and try again.",
        recovery: "retry",
      };
    case "challenge_invalid":
      return { message: "This sign-in took too long. Start again with your password.", recovery: "restart" };
    case "staff_locked":
      return { message: lockedMessage(err.problem.locked_until), recovery: "restart" };
    case "totp_already_enrolled":
      return { message: "Your authenticator is already set up. Sign in again and enter its code.", recovery: "restart" };
    case "rate_limited":
      return { message: "Too many attempts from here. Wait a minute, then try again.", recovery: "retry" };
    case "validation_failed":
      return { message: err.problem.detail ?? "Check the form and try again.", recovery: "retry" };
    case "forbidden":
      return { message: "Your role does not allow this. Ask someone in compliance.", recovery: "retry" };
    case "kyc_already_decided":
      return { message: "Someone already decided this application. The queue has been refreshed.", recovery: "restart" };
    case "wallet_already_frozen":
      return { message: "This wallet is already frozen that way.", recovery: "restart" };
    case "wallet_not_frozen":
      return { message: "This wallet is not frozen any more. The page has been refreshed.", recovery: "restart" };
    case "wallet_closed":
      return { message: "This wallet is closed. Closed wallets cannot be frozen or unfrozen.", recovery: "restart" };
    case "check_unavailable":
      return {
        message: "This check cannot run from here. It still runs every night on its own.",
        recovery: "retry",
      };
    case "check_failed":
      return { message: "The check could not start. Wait a minute and run it again.", recovery: "retry" };
    case "self_approval":
      return {
        message: "You drafted this adjustment. Someone else has to approve or reject it.",
        recovery: "retry",
      };
    case "adjustment_already_decided":
      return {
        message: "Someone already decided this adjustment. The queue has been refreshed.",
        recovery: "restart",
      };
    case "adjustment_overdraw":
      return {
        message: "Approving this would take a wallet below zero, so nothing was posted. The draft is still waiting.",
        recovery: "retry",
      };
    default:
      return { message: err.problem.detail ?? "Something went wrong. Try again.", recovery: "retry" };
  }
}

function lockedMessage(lockedUntil: string | null | undefined): string {
  if (!lockedUntil) return "Too many failed attempts. Sign-in is locked for a while.";
  const at = new Date(lockedUntil);
  if (Number.isNaN(at.getTime())) return "Too many failed attempts. Sign-in is locked for a while.";
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `Too many failed attempts. Sign-in is locked until ${time}.`;
}
