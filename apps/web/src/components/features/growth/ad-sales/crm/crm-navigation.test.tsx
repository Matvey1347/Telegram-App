import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrmNavigation } from "./crm-navigation";
import { authKeys } from "@/lib/query-keys";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

const navigation = vi.hoisted(() => ({ pathname: "/ad-sales" }));
const look = vi.hoisted(() => ({ design: "classic" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: look }) }));
vi.mock("@/components/features/operations/ai/crm-ai-usage", () => ({ CrmAiUsage: () => null }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

describe("CrmNavigation", () => {
  beforeEach(() => {
    navigation.pathname = "/ad-sales";
  });

  it("uses one Ad Sales tab bar without CRM contact-view tabs", () => {
    renderNavigation(
      <CrmNavigation canViewInbox canViewSales />,
    );

    const nav = screen.getByRole("navigation", { name: "CRM navigation" });
    expect(nav.className).toContain("rounded-[18px]");
    expect(screen.getByRole("link", { name: "Clients" }).className).toContain(
      "after:bg-blue-500",
    );
    expect(screen.getByRole("link", { name: /Inbox 3/ })).toHaveAttribute(
      "href",
      "/ad-sales/inbox",
    );
    expect(screen.queryByRole("link", { name: "All contacts" })).toBeNull();
    expect(screen.queryByText("Follow-up")).toBeNull();
    expect(screen.getByRole("link", { name: "Deals" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Analytics" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Calendar" })).toBeNull();
  });

  it("does not expose tabs that the member cannot access", () => {
    renderNavigation(
      <CrmNavigation canViewInbox={false} canViewSales={false} />,
    );

    expect(screen.queryByRole("link", { name: /Inbox/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Deals" })).toBeNull();
    expect(screen.getByRole("link", { name: "Clients" })).toBeTruthy();
  });

  it("shows source configuration under the translated settings tab", () => {
    renderNavigation(
      <CrmNavigation
        canViewInbox={false}
        canViewSales={false}
        canViewSettings
      />,
    );

    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/ad-sales/settings",
    );
  });

  it.each([
    ["v2", ["adSales.crm.viewOwn"], 1],
    ["v2", ["adSales.sales.view"], 0],
    ["classic", ["adSales.crm.viewOwn"], 0],
  ])("on the deals page, which passes no access, %s with %j shows %i Settings tabs", (design, permissionKeys, count) => {
    navigation.pathname = "/ad-sales/sales";
    look.design = design;
    renderNavigation(<CrmNavigation />, { workspace: { access: { isOwner: false, permissionKeys } } });
    expect(screen.queryAllByRole("link", { name: "Settings" })).toHaveLength(count);
    look.design = "classic";
  });
});

function renderNavigation(node: ReactNode, me?: object) {
  const client = new QueryClient();
  if (me) client.setQueryData(authKeys.me(), me);
  client.setQueryData(telegramCrmKeys.inboxFacets(), { unread: 3 });
  return render(
    <QueryClientProvider client={client}>
      {node}
    </QueryClientProvider>,
  );
}
