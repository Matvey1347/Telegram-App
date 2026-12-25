import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import navigation from "@/i18n/locales/en/navigation";
import type { NavigationAccess } from "../navigation-model";
import { NavigationV2 } from "./navigation-v2";
import { activeSubPage } from "./sub-pages";

const route = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(route.search) }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: keyof typeof navigation) => navigation[key] ?? key }),
}));

const everything: NavigationAccess = { canViewAdmin: true };
const show = (pathname: string, access = everything) => render(<NavigationV2 pathname={pathname} access={access} />);
const subPages = (section: string) => screen.getByRole("button", { name: `${section}: pages of the section` });
const link = (name: string) => screen.getByRole("link", { name });

describe("NavigationV2", () => {
  beforeEach(() => {
    route.search = "";
    window.localStorage.clear();
  });

  it("keeps the section routes and unfolds the sub-pages of the open section", () => {
    route.search = "section=promo";
    show("/ad-campaigns");
    expect(link("ADS")).toHaveAttribute("aria-current", "page");
    expect(link("Promo")).toHaveAttribute("aria-current", "page");
    expect(link("Campaigns")).not.toHaveAttribute("aria-current");
    expect(link("Mutual promotion")).toHaveAttribute("href", "/ad-campaigns?section=mutual-promotion");
    expect(subPages("ADS")).toHaveAttribute("aria-expanded", "true");
    expect(subPages("CRM")).toHaveAttribute("aria-expanded", "false");
  });

  it("puts analytics next to the dashboard and marks only the page on screen", () => {
    show("/analytics");
    const names = screen.getAllByRole("link").map((item) => item.textContent);
    expect(names.slice(0, 2)).toEqual([navigation["navigation.overview"], "Analytics"]);
    expect(link("Analytics")).toHaveAttribute("aria-current", "page");
    expect(link(navigation["navigation.overview"])).not.toHaveAttribute("aria-current");
  });

  it("keeps only AI under Operations and hides the empty group without AI access", () => {
    const { unmount } = show("/ai/agents");
    const operations = within(screen.getByRole("region", { name: "Operations" }));
    expect(operations.getAllByRole("link")).toEqual([link("AI")]);
    expect(link("AI")).toHaveAttribute("href", "/ai");
    expect(link("AI")).toHaveAttribute("aria-current", "page");
    for (const name of ["Agents", "Scheduled tasks", "Trash"]) expect(screen.queryByRole("link", { name })).toBeNull();
    unmount();
    show("/", { canViewAdmin: false, effectiveFeatureIds: ["operations"], effectivePermissionKeys: [] });
    expect(screen.queryByRole("region", { name: "Operations" })).toBeNull();
  });

  it("keeps Posts active with the calendar selected on a direct link", () => {
    show("/telegram-posts/c1/calendar");
    expect(link("Channel calendar")).toHaveAttribute("aria-current", "page");
  });

  it("remembers sections folded by hand after the page mounts a new shell", () => {
    const first = show("/ad-campaigns");
    fireEvent.click(subPages("ADS"));
    fireEvent.click(screen.getByRole("button", { name: "Telegram" }));
    first.unmount();
    show("/ad-campaigns");
    expect(subPages("ADS")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Telegram" })).toHaveAttribute("aria-expanded", "false");
  });

  it("hides sections and sub-pages the member may not open", () => {
    show("/ad-sales", {
      canViewAdmin: false,
      effectiveFeatureIds: ["dashboard", "adSales.crm"],
      effectivePermissionKeys: ["adSales.crm.viewOwn"],
    });
    expect(link("Inbox")).toHaveAttribute("href", "/ad-sales/inbox");
    for (const name of ["Finance", "Deals", "ADS", "AI", "Trash"]) expect(screen.queryByRole("link", { name })).toBeNull();
  });

  it("finds the sub-page on screen from the address", () => {
    const none = new URLSearchParams();
    expect(activeSubPage("/ad-sales", "/ad-sales/clients/1", none, "campaigns")).toBe("contacts");
    expect(activeSubPage("/ad-sales", "/ad-sales/inbox", none, "campaigns")).toBe("inbox");
    expect(activeSubPage("/ad-campaigns", "/ad-campaigns", none, "own-promotion")).toBe("mutual-promotion");
    expect(activeSubPage("/telegram-posts", "/telegram-posts/c1/calendar", none, "campaigns")).toBe("calendar");
    expect(activeSubPage("/telegram-posts", "/telegram-posts/summary", none, "campaigns")).toBe("summary");
  });

  it("opens resources without sub-pages and keeps the item lit on every old tab link", () => {
    for (const search of ["", "tab=channels", "tab=networks", "tab=accounts", "tab=channels&lifecycle=archive"]) {
      route.search = search;
      const view = show("/telegram-channels");
      expect(link("Resources")).toHaveAttribute("href", "/telegram-channels?tab=channels");
      expect(link("Resources")).toHaveAttribute("aria-current", "page");
      expect(screen.queryByRole("button", { name: /^Resources/ })).toBeNull();
      for (const name of ["Channels", "Networks", "Telegram accounts"]) expect(screen.queryByRole("link", { name })).toBeNull();
      view.unmount();
    }
    show("/", { canViewAdmin: false, effectiveFeatureIds: ["dashboard", "posts"] });
    expect(screen.queryByRole("link", { name: "Resources" })).toBeNull();
  });
});
