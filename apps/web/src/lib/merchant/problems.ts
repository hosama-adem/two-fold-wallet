import type { Problem } from "@/lib/api/problem";
import { describeSendProblem, type ProblemView } from "@/lib/send/problems";

/** Merchant copy talks about the shop and the code; the rest reuses send. */
export function describeMerchantProblem(problem: Problem): ProblemView {
  switch (problem.code) {
    case "invalid_qr":
      return {
        code: problem.code,
        title: "This code isn't genuine",
        body: "Twofold could not verify it, so nothing moved. Ask the shop to show their QR again, or type their code.",
        action: "recipient",
        actionLabel: "Scan again",
      };
    case "qr_amount_mismatch":
      return {
        code: problem.code,
        title: "This code has a fixed amount",
        body: "Pay the amount on the code, or ask the shop for a new one. Nothing moved.",
        action: "review",
        actionLabel: "Back to the payment",
      };
    case "merchant_not_found":
      return {
        code: problem.code,
        title: "No shop with that code",
        body: problem.detail?.trim() || "Check the code on the sticker and try again.",
        action: "recipient",
        actionLabel: "Try another code",
      };
    case "merchant_unavailable":
      return {
        code: problem.code,
        title: "Shop not taking payments",
        body: "This shop cannot receive money right now. Nothing moved.",
        action: "home",
        actionLabel: "Back home",
      };
    case "self_transfer":
      return {
        code: problem.code,
        title: "That's your shop",
        body: "You cannot pay your own QR. Show it to a customer instead.",
        action: "recipient",
        actionLabel: "Scan another code",
      };
  }
  const view = describeSendProblem(problem);
  if (problem.code === "insufficient_funds") {
    return { ...view, title: "Not enough to pay", body: "Your available balance does not cover this payment." };
  }
  return view;
}
