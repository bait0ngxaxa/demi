import type { NextConfig } from "next";

import { ACTIVATION_SLIPS_CONTENT_SECURITY_POLICY } from "./src/modules/workforce/transport/activation-slips-html";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // LIFF transport rewrites must preserve the original origin/URL and Flight headers.
  // Next's default loopback normalization can turn an internal rewrite into an HTTP hop.
  skipProxyUrlNormalize: true,
  experimental: {
    serverActions: {
      bodySizeLimit: "6mb",
    },
  },
  outputFileTracingIncludes: {
    "/api/v1/hospital/reporting/export": ["./docs/Dashboard App Demi.xlsx"],
    // Readiness compares the shipped migration directories with _prisma_migrations.
    "/api/health": ["./prisma/migrations/**/migration.sql"],
  },
  async headers() {
    const selfRegistrationHeaders = [
      { key: "Cache-Control", value: "no-store, max-age=0" },
      { key: "Pragma", value: "no-cache" },
      { key: "Expires", value: "0" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ];
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        ],
      },
      // Next skips a handler's CSP when a config header is already present.
      {
        source: "/app/workforce/slips",
        headers: [{ key: "Content-Security-Policy", value: ACTIVATION_SLIPS_CONTENT_SECURITY_POLICY }],
      },
      { source: "/register", headers: selfRegistrationHeaders },
      { source: "/api/v1/self-registration/:path*", headers: selfRegistrationHeaders },
    ];
  },
};

export default nextConfig;
