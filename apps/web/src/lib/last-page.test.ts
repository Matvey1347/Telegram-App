import { describe, expect, it } from "vitest";
import { isPlainAppLaunch, isRememberablePath, resolveLaunchRedirect } from "./last-page";

describe("isRememberablePath", () => {
  it("accepts internal app routes and nested pages", () => {
    expect(isRememberablePath("/ad-sales/deals")).toBe(true);
    expect(isRememberablePath("/telegram-posts/ch1/calendar")).toBe(true);
    expect(isRememberablePath("/publication-calendar")).toBe(true);
  });
  it("rejects service, unknown, external and malformed paths", () => {
    for (const p of ["/", "/login", "/register", "/reset-password", "/error", "/finance-x", "//evil.com", "/ad-sales/../login", "/ad-sales?x=1", "https://evil.com", "/finance/\\x", "", null, undefined])
      expect(isRememberablePath(p as string)).toBe(false);
  });
});

describe("resolveLaunchRedirect", () => {
  const saved = "/ad-sales/deals";
  it("opens the saved page for a plain launch and the PWA start_url", () => {
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved })).toBe(saved);
    expect(resolveLaunchRedirect({ pathname: "/", search: "?source=pwa", saved })).toBe(saved);
  });
  it("lets an explicit deep link win", () => {
    expect(resolveLaunchRedirect({ pathname: "/trash", search: "", saved })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "?tgWebAppStartParam=x", saved })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "?startapp=x", saved })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "?code=abc&state=1", saved })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "", hash: "#tgWebAppData=x", saved })).toBeNull();
  });
  it("ignores missing, invalid or foreign saved paths", () => {
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved: null })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved: "/login" })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved: "//evil.com" })).toBeNull();
  });
  it("is not a launch outside the root", () => {
    expect(isPlainAppLaunch("/ad-sales", "", "")).toBe(false);
  });
});
