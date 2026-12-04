/** The only sentence a customer sees while a payment is held. Never "fraud". */
export const REVIEW_SENTENCE = "This payment needs a quick review.";

export function customerStatusWords(status: string): string {
  if (status === "needs_review") return "Needs a quick review";
  if (!status) return status;
  return status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ");
}
