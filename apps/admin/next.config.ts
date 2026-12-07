import type { NextConfig } from "next";

import { staticSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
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
