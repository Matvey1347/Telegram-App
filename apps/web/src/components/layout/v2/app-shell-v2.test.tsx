import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type { Appearance } from "@/lib/appearance";
import { AppShell } from "../app-shell";

const mocks = vi.hoisted(() => ({ choose: vi.fn(), appearance: { design: "v2", theme: "light" } as { design: string; theme: string }, pathname: "/settings", search: "", workspaceId: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: mocks.appearance as Appearance }) }));
vi.mock("@/providers/i18n-provider", () => {
  const i18n = { locale: "en", setLocale: vi.fn(), t: (key: string) => key };
  return { useI18n: () => i18n, useOptionalI18n: () => i18n };
});
vi.mock("@/lib/api", () => ({ accountApi: { shell: vi.fn().mockResolvedValue(null) } }));
vi.mock("@/providers/query-provider", () => ({ clearPersistedQueryCache: vi.fn() }));
vi.mock("../use-global-refresh", () => ({ useGlobalRefresh: () => ({ refreshing: false, handleGlobalRefresh: vi.fn() }) }));
vi.mock("../use-workspace-switch", () => ({
  useWorkspaceSwitch: () => ({ workspaces: [], selectedWorkspaceId: mocks.workspaceId, activeWorkspaceId: mocks.workspaceId, switchWorkspace: vi.fn() }),
}));
vi.mock("@/components/layout/use-system-bot-workspace-sync", () => ({ useSystemBotWorkspaceSync: vi.fn() }));
vi.mock("../use-appearance-preference", () => ({ useAccountAppearanceSync: vi.fn(), useAppearancePreference: () => ({ choose: mocks.choose, pending: false }) }));
vi.mock("@/hooks/use-last-page-memory", () => ({ useLastPageMemory: vi.fn() }));
vi.mock("@/providers/finance-display-provider", () => ({
  FinanceDisplayProvider: ({ children }: { children: React.ReactNode }) => children,
  useFinanceDisplay: () => ({ currency: "USD", canChoose: false, setCurrency: vi.fn() }),
}));
vi.mock("@/components/features/operations/notifications/notification-center", () => ({ NotificationCenter: () => null }));
vi.mock("@/components/layout/global-search-box", () => ({ GlobalSearchButton: () => null }));

function mount(design: string) {
  mocks.appearance = { design, theme: "light" };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AppShell>content</AppShell></QueryClientProvider>);
}

describe("AppShell designs", () => {
  afterEach(() => { mocks.workspaceId = ""; });
  it("keeps an open page window when the initial workspace loads, and resets it on a workspace switch", () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return <><button onClick={() => setOpen(true)}>Saved messages</button>{open && <div role="dialog">Saved messages window</div>}</>;
    }
    mocks.appearance = { design: "v2", theme: "light" };
    mocks.workspaceId = "";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => <QueryClientProvider client={client}><AppShell><Page /></AppShell></QueryClientProvider>;
    const { rerender, unmount } = render(tree());
    const button = screen.getByRole("button", { name: "Saved messages" });
    fireEvent.click(button);
    mocks.workspaceId = "workspace-a";
    rerender(tree());
    expect(screen.getByRole("button", { name: "Saved messages" })).toBe(button);
    expect(screen.getByRole("dialog")).toHaveTextContent("Saved messages window");
    mocks.workspaceId = "workspace-b";
    rerender(tree());
    expect(screen.getByRole("button", { name: "Saved messages" })).not.toBe(button);
    expect(screen.queryByText("Saved messages window")).toBeNull();
    unmount();
  });
  it("renders the classic shell without any part of the new one", () => {
    const { container } = mount("classic");
    expect(container.querySelector("#app-sidebar")).not.toBeNull();
    expect(container.querySelector("[data-v2-sidebar]")).toBeNull();
  });

  it("slides the menu over the page and gives focus back when it closes", () => {
    const { container } = mount("v2");
    expect(container.querySelector("#app-sidebar")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    const trigger = screen.getByRole("button", { name: "navigation.open" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "navigation.sidebar" })).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(trigger).toHaveFocus();
  });

  it("keeps the theme inside the currency and language popover", () => {
    mount("v2");
    fireEvent.click(screen.getAllByRole("button", { name: /^navigation\.preferences/ })[0]);
    const popover = screen.getByRole("dialog", { name: "navigation.preferences" });
    expect(within(popover).getByRole("group", { name: "navigation.language" })).toBeVisible();
    const theme = within(popover).getByRole("group", { name: "navigation.theme" });
    expect(within(theme).getByRole("button", { pressed: true })).toHaveTextContent("navigation.theme.light");
    fireEvent.click(within(theme).getByRole("button", { name: "navigation.theme.dark" }));
    expect(mocks.choose).toHaveBeenCalledWith({ design: "v2", theme: "dark" });
  });

  it("shows the signed-in account in the bar and at the bottom of the menu", () => {
    const { container } = mount("v2");
    for (const place of ["header", "[data-v2-sidebar]"])
      expect(container.querySelector(`${place} a[href="/account"]`)).not.toBeNull();
  });

  it("opens the same page with its parameters in the old design", () => {
    mocks.pathname = "/ad-campaigns";
    mocks.search = "section=promo&promoId=1";
    const { unmount } = mount("v2");
    const oldDesign = () => screen.getByText("navigation.oldDesign").closest("a");
    expect(oldDesign()).toHaveAttribute("href", "/old/ad-campaigns?section=promo&promoId=1");
    unmount();
    mocks.pathname = "/";
    mocks.search = "source=pwa";
    mount("v2");
    // The launch mark of the installed app would end the visit at once.
    expect(oldDesign()).toHaveAttribute("href", "/old");
    // On desktop too, not only in the phone part of the menu.
    expect(oldDesign()?.closest(".phoneOnly")).toBeNull();
  });

  it("leads from the old design back to the same page in the new one", () => {
    const newDesign = () => screen.getByText("navigation.newDesign").closest("a");
    mocks.pathname = "/ad-campaigns";
    mocks.search = "section=promo&promoId=1";
    const { unmount } = mount("classic");
    expect(newDesign()).toHaveAttribute("href", "/new/ad-campaigns?section=promo&promoId=1");
    unmount();
    mocks.pathname = "/";
    mocks.search = "";
    mount("classic");
    expect(newDesign()).toHaveAttribute("href", "/new");
  });
});
