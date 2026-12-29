import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";

const mocks = vi.hoisted(() => ({
  pathname: "/settings", design: "classic", clear: vi.fn(), reload: vi.fn(), toast: vi.fn(), progress: vi.fn(), dismiss: vi.fn(), fresh: false,
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ locale: "en", setLocale: vi.fn(), t: (key: string) => key }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: mocks.toast, setProgress: mocks.progress, clearProgress: mocks.dismiss }) }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: mocks.design } }) }));
vi.mock("@/lib/api", () => ({ accountApi: { shell: vi.fn().mockResolvedValue(null) }, withFreshApiReads: async (run: () => Promise<void>) => { mocks.fresh = true; try { await run(); } finally { mocks.fresh = false; } } }));
vi.mock("@/lib/refresh-app-data", () => ({ clearRefreshableCache: mocks.clear, reloadWorkspaceData: mocks.reload }));
vi.mock("@/providers/query-provider", () => ({ clearPersistedQueryCache: vi.fn() }));
vi.mock("./use-workspace-switch", () => ({ useWorkspaceSwitch: () => ({ workspaces: [], selectedWorkspaceId: "", activeWorkspaceId: "", switchWorkspace: vi.fn() }) }));
vi.mock("@/components/layout/use-system-bot-workspace-sync", () => ({ useSystemBotWorkspaceSync: vi.fn() }));
vi.mock("@/hooks/use-last-page-memory", () => ({ useLastPageMemory: vi.fn() }));
vi.mock("@/providers/finance-display-provider", () => ({ FinanceDisplayProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/layout/app-navigation", () => ({ AppNavigation: () => null, canOpenNavigationPath: () => true }));
vi.mock("@/components/layout/global-search-box", () => ({ GlobalSearchButton: () => null }));
vi.mock("@/components/features/operations/notifications/notification-center", () => ({ NotificationCenter: () => null }));
vi.mock("@/components/layout/language-switcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/layout/mobile-account-link", () => ({ MobileAccountLink: () => null }));
vi.mock("@/components/layout/pull-to-refresh", () => ({ PullToRefresh: () => null }));
vi.mock("@/components/layout/app-pwa-navigation", () => ({ AppPwaNavigation: () => null }));
vi.mock("@/components/icons/icon-avatar", () => ({ IconAvatar: () => null }));
vi.mock("@/components/layout/system-brand-logo", () => ({ SystemBrandLogo: () => null }));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AppShell>content</AppShell></QueryClientProvider>);
  return screen.getAllByRole("button", { name: "navigation.refreshData" })[0];
}

describe("AppShell refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pathname = "/settings";
    mocks.design = "classic";
    mocks.fresh = false;
    mocks.clear.mockImplementation(async () => { expect(mocks.fresh).toBe(true); });
    mocks.reload.mockImplementation(async () => { expect(mocks.fresh).toBe(true); });
  });

  it("keeps refresh working in the new design without showing a progress banner", async () => {
    mocks.design = "v2";
    const button = mount();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.reload).toHaveBeenCalledOnce());
    expect(mocks.clear).toHaveBeenCalledBefore(mocks.reload);
    expect(mocks.progress).not.toHaveBeenCalled();
    expect(button).toBeEnabled();
  });

  it.each(["/", "/settings"])("refreshes data on %s and restores the button", async (path) => {
    mocks.pathname = path;
    let finish!: () => void;
    mocks.reload.mockImplementation(() => {
      expect(mocks.fresh).toBe(true);
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    const button = mount();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.reload).toHaveBeenCalledOnce());
    expect(button).toBeDisabled();
    expect(mocks.clear).toHaveBeenCalledBefore(mocks.reload);
    expect(mocks.progress).toHaveBeenCalledTimes(path === "/" ? 0 : 3);
    finish();
    await waitFor(() => expect(button).toBeEnabled());
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it.each(["/", "/settings"])("reports failure and restores the button on %s", async (path) => {
    mocks.pathname = path;
    mocks.clear.mockRejectedValue(new Error("unavailable"));
    const button = mount();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("navigation.refreshError", "error"));
    expect(button).toBeEnabled();
    expect(mocks.reload).not.toHaveBeenCalled();
  });
  it.each(["/", "/settings"])("reports reload failure and clears progress on %s", async (path) => {
    mocks.pathname = path;
    mocks.reload.mockRejectedValue(new Error("unavailable"));
    const button = mount();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("navigation.refreshError", "error"));
    expect(button).toBeEnabled();
    expect(mocks.clear).toHaveBeenCalledBefore(mocks.reload);
    expect(mocks.dismiss).toHaveBeenCalledTimes(path === "/" ? 0 : 1);
  });

});
