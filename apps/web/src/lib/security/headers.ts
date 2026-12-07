// Twin of apps/admin/src/lib/security/headers.ts. Change both.

export type SecurityApp = "web" | "admin";

export type SecurityHeader = { key: string; value: string };

/** 128 bits, safe in the Edge runtime and in Node tests. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Script nonces plus strict-dynamic. Styles stay 'unsafe-inline' because a
 * nonce would make the browser ignore 'unsafe-inline', and the balance bar
 * sets its width with a style attribute.
 * upgrade-insecure-requests is production-only: on http://localhost it
 * rewrites the dev server to https and the page goes blank.
 */
export function contentSecurityPolicy(nonce: string, nodeEnv: string | undefined): string {
  const production = nodeEnv === "production";
  const script = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  if (!production) script.push("'unsafe-eval'");

  const directives = [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
  ];
  if (production) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** Headers that do not need a per-request nonce. Applied to every response. */
export function staticSecurityHeaders(app: SecurityApp): SecurityHeader[] {
  // The customer app opens the camera for a shop QR. The console does not.
  const camera = app === "web" ? "camera=(self)" : "camera=()";
  return [
    {
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "no-referrer" },
    {
      key: "Permissions-Policy",
      value: `${camera}, microphone=(), geolocation=(), payment=()`,
    },
    { key: "X-DNS-Prefetch-Control", value: "off" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}

export function applyDocumentHeaders(
  headers: Headers,
  opts: { app: SecurityApp; nonce: string; nodeEnv?: string },
) {
  headers.set(
    "Content-Security-Policy",
    contentSecurityPolicy(opts.nonce, opts.nodeEnv ?? process.env.NODE_ENV),
  );
  headers.set("Cache-Control", "no-store");
}
