import { describe, expect, it } from "vitest";
import { isPlainAppLaunch, isRememberablePath, launchGuardScript, resolveLaunchRedirect, toRestorablePath } from "./last-page";

describe("isRememberablePath", () => {
  it("accepts internal app routes and nested pages", () => {
    expect(isRememberablePath("/ad-sales/deals")).toBe(true);
    expect(isRememberablePath("/")).toBe(true);
    expect(isRememberablePath("/publication-calendar")).toBe(true);
  });
  it("maps detail pages (incl. /telegram/channels/[id]) to their static parent, never the id URL", () => {
    expect(toRestorablePath("/telegram/channels/abc")).toBe("/telegram-channels");
    expect(toRestorablePath("/telegram-posts/deleted-id/calendar")).toBe("/telegram-posts");
    expect(toRestorablePath("/ad-campaigns/c1")).toBe("/ad-campaigns");
    expect(toRestorablePath("/ad-campaigns/mutual-promotion")).toBe("/ad-campaigns/mutual-promotion");
    expect(toRestorablePath("/promos")).toBe("/promos");
    expect(toRestorablePath("/ad-sales/clients/x/conversations/y")).toBe("/ad-sales");
    expect(isRememberablePath("/telegram-posts/deleted-id/calendar")).toBe(false);
    expect(toRestorablePath("/")).toBe("/");
    expect(toRestorablePath("/login")).toBeNull();
  });
  it("rejects service, unknown, external and malformed paths", () => {
    for (const p of ["/login", "/register", "/reset-password", "/error", "/finance-x", "/telegram-posts/deleted-id/calendar", "//evil.com", "/ad-sales/../login", "/ad-sales?x=1", "https://evil.com", "/finance/\\x", "", null, undefined])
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
  it("ignores a saved page the workspace cannot open", () => {
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved, canOpen: () => false })).toBeNull();
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved, canOpen: (p) => p === saved })).toBe(saved);
    expect(resolveLaunchRedirect({ pathname: "/", search: "", saved: "/" })).toBeNull();
  });
  it("is not a launch outside the root", () => {
    expect(isPlainAppLaunch("/ad-sales", "", "")).toBe(false);
  });
});

describe("launchGuardScript (no default-page frame)", () => {
  const run = (url: string, cookie: string | null) => {
    window.history.replaceState(null, "", url);
    localStorage.setItem("selected-workspace-id", "ws1");
    document.cookie = `rtab_lastpage_ws1=; Path=/; Max-Age=0`;
    if (cookie) document.cookie = `rtab_lastpage_ws1=${encodeURIComponent(cookie)}; Path=/`;
    document.documentElement.removeAttribute("data-nexeloq-launch-pending");
    new Function(launchGuardScript())();
    return document.documentElement.hasAttribute("data-nexeloq-launch-pending");
  };
  it("hides the page only for a plain launch with a remembered page", () => {
    expect(run("/", "/trash")).toBe(true);
    expect(run("/?source=pwa", "/trash")).toBe(true);
    expect(run("/new?source=pwa", "/trash")).toBe(true);
    expect(run("/", null)).toBe(false);
    expect(run("/", "/")).toBe(false);
    expect(run("/?startapp=x", "/trash")).toBe(false);
    expect(run("/trash", "/trash")).toBe(false);
  });
});
