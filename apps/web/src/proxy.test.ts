import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch as doesProxyMatch } from "next/experimental/testing/server";
import nextConfig from "../next.config";
import { config, proxy } from "./proxy";

describe("reset password locale hint", () => {
  it("makes a supported email locale available to SSR and persists it", () => {
    const response = proxy(
      new NextRequest(
        "https://app.example.test/reset-password?token=secret&locale=ru",
      ),
    );

    expect(response.headers.get("x-middleware-request-cookie")).toContain(
      "telegram-system-locale=ru",
    );
    expect(response.cookies.get("telegram-system-locale")?.value).toBe("ru");
  });

  it("ignores an unsupported locale hint", () => {
    const response = proxy(
      new NextRequest(
        "https://app.example.test/reset-password?token=secret&locale=invalid",
      ),
    );

    expect(response.cookies.get("telegram-system-locale")).toBeUndefined();
  });
});

const visit = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`https://app.example.test${path}`, { headers: { "sec-fetch-dest": "document", ...headers } }));
const from = (page: string, extra = {}) => ({ referer: `https://app.example.test${page}`, ...extra });

describe("the new design address", () => {
  it("redirects the removed new-design analytics page to Today while keeping classic analytics", () => {
    expect(visit("/new/analytics").headers.get("location")).toBe("https://app.example.test/new");
    expect(visit("/analytics").headers.get("location")).toBeNull();
  });
  it("serves the same page behind /new and tells the server render about it", () => {
    for (const [path, page] of [["/new", "/"], ["/new/finance?tab=a", "/finance?tab=a"], ["/new//evil", "/evil"]]) {
      const response = visit(path);
      expect(response.headers.get("x-middleware-rewrite")).toBe(`https://app.example.test${page}`);
      expect(response.headers.get("x-middleware-request-x-nexeloq-new-design")).toBe("1");
      expect(response.headers.get("x-middleware-request-x-nexeloq-new-design-search") ?? "").toBe(new URL(path, "https://app.example.test").search);
    }
  });

  it("ends the visit that /old started and keeps the reset-password language", () => {
    const response = visit("/new/reset-password?locale=ru", { cookie: "nexeloq-design-choice=classic.light; nexeloq-design-view=classic" });
    expect(response.cookies.get("nexeloq-design-view")?.value).toBe("");
    expect(response.cookies.get("telegram-system-locale")?.value).toBe("ru");
  });

  it("returns from an /old visit to the plain address of a member whose own design is the new one", () => {
    for (const choice of ["", "nexeloq-design-choice=v2.dark; ", "nexeloq-appearance=classic.dark; "]) {
      const response = visit("/new/finance?tab=a", from("/finance", { cookie: `${choice}nexeloq-design-view=classic` }));
      expect(response.headers.get("location")).toBe("https://app.example.test/finance?tab=a");
      expect(response.cookies.get("nexeloq-design-view")?.value).toBe("");
    }
    expect(visit("/new/finance", { cookie: "nexeloq-design-choice=classic.dark; nexeloq-design-view=classic" }).headers.get("location")).toBeNull();
  });

  it("starts the installed app in the member's own design, not in a forgotten /old visit", () => {
    const response = visit("/?source=pwa", { cookie: "nexeloq-design-view=classic" });
    expect(response.headers.get("location")).toBe("https://app.example.test/");
    expect(response.cookies.get("nexeloq-design-view")?.value).toBe("");
    expect(visit("/?source=pwa").headers.get("location")).toBeNull();
    expect(visit("/", { cookie: "nexeloq-design-view=classic" }).headers.get("location")).toBeNull();
  });

  it("brings back a request that lost the prefix on the way from a /new page", () => {
    expect(visit("/finance?tab=a", from("/new/ai")).headers.get("location")).toBe("https://app.example.test/new/finance?tab=a");
    expect(visit("/ai", { ...from("/new"), rsc: "1", "sec-fetch-dest": "empty" }).status).toBe(307);
  });

  it("leaves the old design, /old visits, data requests and Groshly alone", () => {
    expect(visit("/finance", from("/ai")).headers.get("location")).toBeNull();
    expect(visit("/finance", from("/newsletter")).headers.get("location")).toBeNull();
    expect(visit("/finance", from("/new/ai", { cookie: "nexeloq-design-view=classic" })).headers.get("location")).toBeNull();
    expect(visit("/finance", from("/new/ai", { "sec-fetch-dest": "empty" })).headers.get("location")).toBeNull();
    expect(visit("/finance/bot-1", from("/new/ai")).headers.get("location")).toBeNull();
    expect(visit("/new/finance/bot-1").headers.get("location")).toBe("https://app.example.test/finance/bot-1");
  });

  it("runs for /new and for pages opened from it, never for plain pages, the API or files", () => {
    const runs = (url: string, headers = {}) => doesProxyMatch({ config, nextConfig, url, headers });
    expect(runs("/new")).toBe(true);
    expect(runs("/new/finance")).toBe(true);
    expect(runs("/finance", from("/new/ai?x=1"))).toBe(true);
    expect(runs("/?source=pwa")).toBe(true);
    expect(runs("/")).toBe(false);
    expect(runs("/finance")).toBe(false);
    expect(runs("/finance", from("/ai"))).toBe(false);
    for (const url of ["/api/health", "/old/finance", "/sw.js", "/_next/static/a.js"]) expect(runs(url, from("/new"))).toBe(false);
  });
});
