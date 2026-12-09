import path from "node:path";
import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

import { staticSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: "standalone",
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."),
  async rewrites() {
    // The browser calls /admin/v1/*; the route handler attaches the staff
    // cookie and forwards to the Go API.
    return [{ source: "/admin/v1/:path*", destination: "/api/admin/v1/:path*" }];
  },
  async headers() {
    return [{ source: "/:path*", headers: staticSecurityHeaders("admin") }];
  },
};

export default nextConfig;
