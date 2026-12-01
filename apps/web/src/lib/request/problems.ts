import type { Problem } from "@/lib/api/problem";
import { describeSendProblem, type ProblemView } from "@/lib/send/problems";

/** Ask copy stays close to send. Pay copy talks about the request, not a new transfer. */
export function describeRequestProblem(problem: Problem, where: "ask" | "pay"): ProblemView {
  if (problem.code === "request_not_pending") {
    return {
      code: problem.code,
      title: "This request moved on",
      body: problem.detail?.trim() || "It is no longer waiting. Nothing was charged.",
      action: "home",
      actionLabel: "Back to requests",
    };
  }

  if (problem.code === "validation_failed" && /yourself/i.test(problem.detail ?? "")) {
    return {
      code: problem.code,
      title: "That's you",
      body: "You cannot request money from yourself.",
      action: "recipient",
      actionLabel: "Choose someone else",
    };
  }

  const view = describeSendProblem(problem);
  if (where === "pay" && problem.code === "not_found") {
    return {
      ...view,
      title: "Request not here",
      body: problem.detail?.trim() || "This request is not in your inbox or outbox.",
      action: "home",
      actionLabel: "Back to requests",
    };
  }
  if (where === "pay" && problem.code === "insufficient_funds") {
    return {
      ...view,
      title: "Not enough to pay",
      body: "Your available balance does not cover the amount plus the fee.",
      action: "review",
      actionLabel: "Back to the request",
    };
  }
  return view;
}
