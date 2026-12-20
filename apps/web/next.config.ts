import type { NextConfig } from "next";

// Inline on purpose: next.config.ts is transpiled to a standalone file at start,
// and a relative import of src/ is missing from the Railway runtime image.
/** CRM tabs removed in task 309; old bookmarks land on the deals tab. */
const CRM_REMOVED_ROUTE_REDIRECTS = [
  { source: "/ad-sales/calendar", destination: "/ad-sales/sales", permanent: false },
  { source: "/ad-sales/analytics", destination: "/ad-sales/sales", permanent: false },
] as const;

function configuredDevHostname(value: string | undefined) {
  if (!value) return undefined;
  try {
    return new URL(value).hostname;
  } catch {
    return undefined;
  }
}

const gatewayHostname = configuredDevHostname(
  process.env.NEXT_ALLOWED_DEV_ORIGIN,
);

const liveMode = process.env.NEXT_PUBLIC_NEXELOQ_LIVE_MODE;
const nextConfig: NextConfig = {
  ...((liveMode === "ui" || liveMode === "operator") && process.env.NODE_ENV === "development"
    ? { distDir: `.next/live-${liveMode}` }
    : {}),
  // The floating Next.js development badge overlaps Mini App navigation and
  // is not part of the product UI.
  devIndicators: false,
  // Telegram Mini Apps load the dev site through the Cloudflare Tunnel origin.
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    ...(gatewayHostname ? [gatewayHostname] : []),
  ],
  async redirects() {
    return [...CRM_REMOVED_ROUTE_REDIRECTS];
  },
  async rewrites() {
    if (process.env.RAILWAY_API_PROXY !== "true") {
      return [];
    }
    return [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:4000/api/:path*",
      },
    ];
  },
};

export default nextConfig;
