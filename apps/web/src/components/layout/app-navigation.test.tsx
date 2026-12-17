import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppNavigation } from "./app-navigation";
import { rememberedTabCookieName } from "@/lib/remembered-tab-cookie";

describe("AppNavigation permissions", () => {
  it("places Settings after the operations links", () => {
    render(<AppNavigation pathname="/" canViewAdmin />);
    const items = screen.getAllByRole("link");
    expect(items.at(-2)).toHaveAccessibleName("Trash");
    expect(items.at(-1)).toHaveAccessibleName("Settings");
  });

  it("keeps one CRM entry and lands leads-only roles in their permitted workspace", () => {
    render(
      <AppNavigation
        pathname="/ad-sales/leads"
        canViewAdmin={false}
        effectiveFeatureIds={["adSales.leads"]}
        effectivePermissionKeys={["adSales.leads.view"]}
      />,
    );
    expect(screen.getByRole("link", { name: "CRM" })).toHaveAttribute(
      "href",
      "/ad-sales/leads",
    );
    expect(screen.getByRole("link", { name: "CRM" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("link", { name: "Finance" })).toBeNull();
  });

  it("omits features absent from effective access", () => {
    render(
      <AppNavigation
        pathname="/"
        canViewAdmin={false}
        effectiveFeatureIds={["dashboard", "posts"]}
      />,
    );
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.getByText("Posts")).toBeInTheDocument();
    expect(screen.queryByText("Finance")).not.toBeInTheDocument();
    expect(screen.queryByText("Resources")).not.toBeInTheDocument();
  });

  it("keeps the legacy owner fallback when no access snapshot exists", () => {
    render(
      <AppNavigation
        pathname="/roles"
        canViewAdmin
      />,
    );
    expect(screen.queryByRole("link", { name: "Roles & access" })).toBeNull();
    expect(screen.getByText("Finance")).toBeInTheDocument();
  });

  it("keeps Telegram navigation for posts and calendar access without a separate AI Posting link", () => {
    render(
      <AppNavigation
        pathname="/telegram-posts"
        canViewAdmin={false}
        effectiveFeatureIds={["posts"]}
        effectivePermissionKeys={[]}
      />,
    );

    expect(screen.getByRole("link", { name: "Posts" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Calendar" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Telegram" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "AI Posting" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Growth" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Operations" })).toBeNull();
  });

  it("shows CRM when either CRM or legacy sales is available", () => {
    const { rerender } = render(
      <AppNavigation
        pathname="/ad-sales"
        canViewAdmin={false}
        effectiveFeatureIds={["adSales.crm"]}
        effectivePermissionKeys={[]}
      />,
    );
    expect(screen.getByRole("link", { name: "CRM" })).toBeInTheDocument();
    rerender(
      <AppNavigation
        pathname="/ad-sales/sales"
        canViewAdmin={false}
        effectiveFeatureIds={["adSales.sales"]}
        effectivePermissionKeys={[]}
      />,
    );
    expect(screen.getByRole("link", { name: "CRM" })).toBeInTheDocument();
  });

  it("keeps notifications, roles and the retired assets page out of the sidebar", () => {
    render(<AppNavigation pathname="/settings/notifications" canViewAdmin />);
    expect(screen.queryByRole("link", { name: "Notifications" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Assets" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Roles" })).toBeNull();
    expect(screen.getByRole("link", { name: "AI Usage" })).toHaveAttribute("href", "/settings/ai-usage");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  });

  it("consolidates Growth ads and Operations under Ads and Operations", () => {
    render(
      <AppNavigation
        pathname="/ad-campaigns/mutual-promotion"
        canViewAdmin
        effectiveFeatureIds={[
          "advertising",
          "workspace",
          "operations",
          "members",
        ]}
      />,
    );

    expect(screen.getByRole("link", { name: "ADS" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getAllByRole("link", { name: "ADS" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.queryByText("Mutual promotion")).not.toBeInTheDocument();
    expect(screen.queryByText("System logs")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Scheduled tasks" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Trash" })).toBeVisible();
    expect(screen.queryByText("Roles & access")).not.toBeInTheDocument();

    const operations = screen.getByRole("region", { name: "Operations" });
    expect(operations).toContainElement(screen.getByRole("link", { name: "AI Usage" }));
    expect(operations).toContainElement(screen.getByRole("link", { name: "Scheduled tasks" }));
    expect(operations).toContainElement(screen.getByRole("link", { name: "Trash" }));
  });

  it("shows Calendar second in Telegram without a disclosure control", () => {
    render(<AppNavigation pathname="/publication-calendar" canViewAdmin />);
    const telegram = screen.getByRole("region", { name: "Telegram" });
    expect([...telegram.querySelectorAll("a")].map((link) => link.textContent)).toEqual([
      "Resources", "Calendar", "Posts", "Bots",
    ]);
    expect(telegram.querySelector("button")).toBeNull();
  });
});

describe("AppNavigation remembered CRM tab", () => {
  const cookie = rememberedTabCookieName("crm", "ws1");
  afterEach(() => {
    document.cookie = `${cookie}=; Path=/; Max-Age=0`;
  });

  it("opens the CRM link on the tab remembered for this workspace", () => {
    document.cookie = `${cookie}=sales; Path=/`;
    render(<AppNavigation pathname="/" canViewAdmin workspaceId="ws1" />);
    expect(screen.getByRole("link", { name: "CRM" })).toHaveAttribute("href", "/ad-sales/sales");
  });

  it("ignores another workspace's or an invalid remembered tab", () => {
    document.cookie = `${cookie}=settings; Path=/`;
    const { unmount } = render(<AppNavigation pathname="/" canViewAdmin workspaceId="ws1" />);
    expect(screen.getByRole("link", { name: "CRM" })).toHaveAttribute("href", "/ad-sales");
    unmount();
    document.cookie = `${cookie}=sales; Path=/`;
    render(<AppNavigation pathname="/" canViewAdmin workspaceId="ws2" />);
    expect(screen.getByRole("link", { name: "CRM" })).toHaveAttribute("href", "/ad-sales");
  });
});
