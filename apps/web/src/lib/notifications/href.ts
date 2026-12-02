/**
 * A notice points at the thing that happened.
 * A transfer, top-up, or cash-out carries a receipt reference.
 * A request carries request_id when there is no receipt yet.
 */

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function notificationHref(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  const reference = typeof data.reference === "string" ? data.reference.trim() : "";
  if (reference) return `/activity/${encodeURIComponent(reference)}`;
  const requestId = typeof data.request_id === "string" ? data.request_id.trim() : "";
  if (REQUEST_ID.test(requestId)) return `/requests/${requestId}`;
  return null;
}
