import path from "node:path";
import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

import { staticSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Standalone server for the distroless image. Trace from the repo root so
  // pnpm's hoisted store is included.
  output: "standalone",
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."),
  async rewrites() {
    // Browser calls /v1/*; Next proxies via the BFF route handlers (cookies + auth).
    return [{ source: "/v1/:path*", destination: "/api/v1/:path*" }];
  },
  async headers() {
    return [{ source: "/:path*", headers: staticSecurityHeaders("web") }];
  },
};

export default nextConfig;
