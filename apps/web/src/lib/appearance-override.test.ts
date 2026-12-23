import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as openNew } from "@/app/(internal)/new/[[...path]]/route";
import { GET as openOld } from "@/app/(internal)/old/[[...path]]/route";
import { DESIGN_OVERRIDE_COOKIE, resolveAppearance, writeAppearanceCookie } from "./appearance";
import { applyChromeColor } from "./appearance-chrome";

const open = (path: string, get = openOld) => {
  const response = get(new Request(`https://app.example${path}`));
  return [response.status, response.headers.get("location"), response.headers.get("set-cookie")?.split(";")[0]];
};

describe("/old and /new", () => {
  it("open the same page in the asked design and keep the query", () => {
    expect(open("/old")).toEqual([307, "/", `${DESIGN_OVERRIDE_COOKIE}=classic`]);
    expect(open("/old/ad-campaigns?section=promo")).toEqual([307, "/ad-campaigns?section=promo", `${DESIGN_OVERRIDE_COOKIE}=classic`]);
    expect(open("/new/finance", openNew)).toEqual([307, "/finance", `${DESIGN_OVERRIDE_COOKIE}=v2`]);
  });

  it("never redirect to another site", () => {
    for (const path of ["/old//evil.example", "/old/\\evil.example", "/old///evil.example/x"]) {
      expect(open(path)[1]).toMatch(/^\/[^/\\]/);
    }
  });

  it("win over the saved design until the profile picks one", () => {
    expect(resolveAppearance("v2.dark", "classic")).toEqual({ design: "classic", theme: "dark" });
    expect(resolveAppearance(undefined, undefined)).toEqual({ design: "classic", theme: "light" });
    expect(resolveAppearance("v2.dark", "other")).toEqual({ design: "v2", theme: "dark" });
    document.cookie = `${DESIGN_OVERRIDE_COOKIE}=classic; Path=/`;
    writeAppearanceCookie({ design: "v2", theme: "light" });
    expect(document.cookie).not.toContain(DESIGN_OVERRIDE_COOKIE);
  });
});

describe("browser and Telegram header colour", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="theme-color" content="#0a0a0a">';
    document.documentElement.dataset.theme = "light";
  });
  const color = () => document.querySelector<HTMLMetaElement>("meta")?.content;

  it("follows the v2 theme and gives the classic colours back", () => {
    const setHeaderColor = vi.fn();
    vi.stubGlobal("Telegram", { WebApp: { headerColor: "#212121", isVersionAtLeast: () => true, setHeaderColor } });
    applyChromeColor("classic");
    expect(setHeaderColor).not.toHaveBeenCalled();
    applyChromeColor("v2");
    expect(color()).toBe("#ffffff");
    document.documentElement.dataset.theme = "dark";
    applyChromeColor("v2");
    expect(color()).toBe("#0f1412");
    applyChromeColor("classic");
    expect(color()).toBe("#0a0a0a");
    expect(setHeaderColor.mock.calls.flat()).toEqual(["#ffffff", "#0f1412", "#212121"]);
    vi.unstubAllGlobals();
  });

  it("leaves old Telegram clients alone", () => {
    const setHeaderColor = vi.fn();
    vi.stubGlobal("Telegram", { WebApp: { isVersionAtLeast: () => false, setHeaderColor } });
    applyChromeColor("v2");
    applyChromeColor("classic");
    expect(setHeaderColor).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
