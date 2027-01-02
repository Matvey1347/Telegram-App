import type { NextConfig } from "next";

// Inline on purpose: next.config.ts is transpiled to a standalone file at start,
// and a relative import of src/ is missing from the Railway runtime image.
/** CRM tabs removed in task 309; old bookmarks land on the deals tab. */
const CRM_REMOVED_ROUTE_REDIRECTS = ["", "/new"].flatMap((design) =>
  ["calendar", "analytics"].map((tab) => ({
    source: `${design}/ad-sales/${tab}`,
    destination: `${design}/ad-sales/sales`,
    permanent: false,
  })),
);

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
/**
 * Security headers (frontend-03). CSP starts in Report-Only: violations only show
 * in the browser console. Inline on purpose (see above). Only `frame-ancestors`
 * is enforced, because the session also works inside Telegram Web's frame (#291);
 * it lists the Telegram clients so the Mini App keeps working. X-Frame-Options is
 * NOT set because it cannot allow Telegram origins. Inline scripts still need
 * 'unsafe-inline' until a nonce/hash follow-up.
 */
export const TELEGRAM_FRAME_ANCESTORS = [
  "https://web.telegram.org",
  "https://webk.telegram.org",
  "https://webz.telegram.org",
  "https://*.telegram.org",
  "https://telegram.org",
] as const;

const FRAME_ANCESTORS = `frame-ancestors 'self' ${TELEGRAM_FRAME_ANCESTORS.join(" ")}`;

export function buildContentSecurityPolicy(isDev: boolean) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://telegram.org`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' https: wss:${isDev ? " ws:" : ""}`,
    "frame-src 'self' https://*.telegram.org",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    FRAME_ANCESTORS,
  ].join("; ");
}

export const SECURITY_HEADERS = (isDev: boolean) => [
  { key: "Content-Security-Policy-Report-Only", value: buildContentSecurityPolicy(isDev) },
  { key: "Content-Security-Policy", value: FRAME_ANCESTORS },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_VERSION: process.env.RAILWAY_GIT_COMMIT_SHA ?? "unknown" },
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
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "nexeloq\\.com" }],
        destination: "https://www.nexeloq.com/:path*",
        permanent: true,
      },
      ...CRM_REMOVED_ROUTE_REDIRECTS,
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS(process.env.NODE_ENV === "development"),
      },
    ];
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
