import { describe, expect, it } from "vitest";
import nextConfig, { SECURITY_HEADERS, TELEGRAM_FRAME_ANCESTORS } from "../next.config";

describe("web security headers", () => {
  it("applies Report-Only CSP, nosniff and Referrer-Policy to every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules[0].source).toBe("/:path*");
    const map = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
    expect(map["Content-Security-Policy-Report-Only"]).toContain("default-src 'self'");
    // Only framing is enforced: an embedded session must not be usable from a foreign frame.
    expect(map["Content-Security-Policy"]).toBe(`frame-ancestors 'self' ${TELEGRAM_FRAME_ANCESTORS.join(" ")}`);
    expect(map["X-Content-Type-Options"]).toBe("nosniff");
    expect(map["Referrer-Policy"]).toBeTruthy();
    expect(map["X-Frame-Options"]).toBeUndefined();
  });

  it("lets Telegram clients frame the Mini App", () => {
    const csp = SECURITY_HEADERS(false)[0].value;
    const fa = csp.split("; ").find((d) => d.startsWith("frame-ancestors"))!;
    for (const origin of [
      "https://web.telegram.org",
      "https://webk.telegram.org",
      "https://webz.telegram.org",
      "https://telegram.org",
      "https://*.telegram.org",
    ]) expect(fa).toContain(origin);
    expect(TELEGRAM_FRAME_ANCESTORS.length).toBeGreaterThanOrEqual(5);
    expect(csp).not.toContain("unsafe-eval");
    expect(SECURITY_HEADERS(true)[0].value).toContain("'unsafe-eval'");
  });
});
