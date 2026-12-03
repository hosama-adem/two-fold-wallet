export type PublicSession = {
  token_type: string;
  expires_in: number;
  staff: unknown;
};

/**
 * Splits a sign-in response into the token (for the httpOnly cookie) and the
 * part the browser may see. Returns null when the body is not a session.
 */
export function sessionFromBody(
  body: unknown,
): { accessToken: string; expiresIn: number; publicBody: PublicSession } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.access_token !== "string" || b.access_token === "") return null;
  if (typeof b.expires_in !== "number" || b.expires_in <= 0) return null;
  return {
    accessToken: b.access_token,
    expiresIn: Math.floor(b.expires_in),
    publicBody: {
      token_type: typeof b.token_type === "string" ? b.token_type : "Bearer",
      expires_in: b.expires_in,
      staff: b.staff,
    },
  };
}
