import { resolve } from "node:path";
import type { NextConfig } from "next";

function configuredDevHostname(value: string | undefined) {
  if (!value) return undefined;
  try {
    return new URL(value).hostname;
  } catch {
    return undefined;
  }
}

const gatewayHostname = configuredDevHostname(
  process.env.FINANCE_ALLOWED_DEV_ORIGIN,
);

function configuredApiProxy(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin.replace(/\/$/u, "") : undefined;
  } catch {
    return undefined;
  }
}

const localApiProxy = process.env.FINANCE_API_PROXY === "true";
const apiProxy = configuredApiProxy(process.env.FINANCE_API_PROXY_URL);
const apiTarget = process.env.NODE_ENV === "development" && localApiProxy
  ? "http://127.0.0.1:4001"
  : apiProxy ?? (localApiProxy ? "http://127.0.0.1:4001" : undefined);

/**
 * Security headers (frontend-03). CSP starts in Report-Only: nothing is blocked,
 * violations only show in the browser console. Inline on purpose (see above).
 * `frame-ancestors` lists the Telegram clients so the Mini App keeps working
 * once the policy is enforced; X-Frame-Options is NOT set because it cannot
 * allow Telegram origins. Inline scripts still need 'unsafe-inline' until a
 * nonce/hash follow-up.
 */
export const TELEGRAM_FRAME_ANCESTORS = [
  "https://web.telegram.org",
  "https://webk.telegram.org",
  "https://webz.telegram.org",
  "https://*.telegram.org",
  "https://telegram.org",
] as const;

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
    `frame-ancestors 'self' ${TELEGRAM_FRAME_ANCESTORS.join(" ")}`,
  ].join("; ");
}

export const SECURITY_HEADERS = (isDev: boolean) => [
  { key: "Content-Security-Policy-Report-Only", value: buildContentSecurityPolicy(isDev) },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  turbopack: { root: resolve(__dirname, "../../../..") },
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    ...(gatewayHostname ? [gatewayHostname] : []),
  ],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS(process.env.NODE_ENV === "development"),
      },
    ];
  },
  async rewrites() {
    if (!apiTarget) return [];
    return [
      {
        source: "/api/:path*",
        destination: `${apiTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
