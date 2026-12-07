import { describe, expect, it } from "vitest";

import {
  applyDocumentHeaders,
  contentSecurityPolicy,
  newNonce,
  staticSecurityHeaders,
} from "./headers";

describe("contentSecurityPolicy", () => {
  const nonce = "abc+def/123=";

  it("pins scripts to the nonce and leaves styles inline", () => {
    const csp = contentSecurityPolicy(nonce, "production");
    expect(csp).toContain(`'nonce-${nonce}'`);
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("style-src 'self' 'nonce-");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("allows the dev compiler to eval and does not upgrade localhost", () => {
    const csp = contentSecurityPolicy(nonce, "development");
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });
});

describe("staticSecurityHeaders", () => {
  it("lets the customer app open the camera and locks the console", () => {
    const web = staticSecurityHeaders("web").find((h) => h.key === "Permissions-Policy");
    const admin = staticSecurityHeaders("admin").find((h) => h.key === "Permissions-Policy");
    expect(web?.value).toContain("camera=(self)");
    expect(admin?.value).toContain("camera=()");
    expect(admin?.value).not.toContain("camera=(self)");
  });

  it("sends HSTS and nosniff", () => {
    const headers = staticSecurityHeaders("web");
    expect(headers.find((h) => h.key === "Strict-Transport-Security")?.value).toContain(
      "includeSubDomains",
    );
    expect(headers.find((h) => h.key === "X-Content-Type-Options")?.value).toBe("nosniff");
    expect(headers.find((h) => h.key === "X-Frame-Options")?.value).toBe("DENY");
  });
});

describe("applyDocumentHeaders", () => {
  it("sets a per-request CSP and refuses caches", () => {
    const headers = new Headers();
    const nonce = newNonce();
    applyDocumentHeaders(headers, { app: "web", nonce, nodeEnv: "production" });
    expect(headers.get("Content-Security-Policy")).toContain(`'nonce-${nonce}'`);
    expect(headers.get("Cache-Control")).toBe("no-store");
    expect(nonce.length).toBeGreaterThan(16);
  });
});
