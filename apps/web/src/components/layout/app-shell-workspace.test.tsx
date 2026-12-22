import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

const api = vi.hoisted(() => ({ list: vi.fn(), shell: vi.fn() }));
vi.mock("@/lib/api", () => ({ workspacesApi: { list: api.list }, accountApi: { shell: api.shell }, withFreshApiReads: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings" }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ locale: "en", setLocale: vi.fn(), t: (key: string) => key }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }) }));
vi.mock("@/providers/finance-display-provider", () => ({ FinanceDisplayProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/layout/app-navigation", () => ({ AppNavigation: () => null, canOpenNavigationPath: () => true }));
vi.mock("@/components/layout/global-search-box", () => ({ GlobalSearchButton: () => null }));
vi.mock("@/components/features/operations/notifications/notification-center", () => ({ NotificationCenter: () => null }));
vi.mock("@/components/layout/language-switcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/layout/mobile-account-link", () => ({ MobileAccountLink: () => null }));
vi.mock("@/components/layout/app-pwa-navigation", () => ({ AppPwaNavigation: () => null }));
vi.mock("@/components/layout/use-system-bot-workspace-sync", () => ({ useSystemBotWorkspaceSync: () => {} }));
vi.mock("@/hooks/use-last-page-memory", () => ({ useLastPageMemory: () => {} }));

function WorkspaceConsumer() {
  const workspace = useAppShellWorkspace();
  return <><span data-testid="workspace">{workspace?.workspaceId}</span><button onClick={() => void workspace?.onSwitchWorkspace("two")}>Switch</button></>;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("selected-workspace-id", "one");
  api.list.mockReset().mockResolvedValue([{ id: "one", name: "One" }, { id: "two", name: "Two" }]);
  api.shell.mockReset().mockResolvedValue({});
});

it("switches workspace and clears the previous workspace cache", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["telegram-channels"], ["private to one"]);
  client.setQueryData(["unrelated"], ["preserved"]);
  render(<QueryClientProvider client={client}><AppShell><WorkspaceConsumer /></AppShell></QueryClientProvider>);
  await waitFor(() => expect(screen.getByTestId("workspace").textContent).toBe("one"));
  fireEvent.click(screen.getByText("Switch"));
  await waitFor(() => expect(screen.getByTestId("workspace").textContent).toBe("two"));
  await waitFor(() => expect(client.getQueryCache().find({ queryKey: ["telegram-channels"] })).toBeUndefined());
  expect(client.getQueryData(["unrelated"])).toEqual(["preserved"]);
  expect(localStorage.getItem("selected-workspace-id")).toBe("two");
});

it("keeps the selected workspace when the workspace list request fails", async () => {
  api.list.mockRejectedValue(new Error("unavailable"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AppShell><WorkspaceConsumer /></AppShell></QueryClientProvider>);
  await waitFor(() => expect(client.getQueryState(["workspaces"])?.status).toBe("error"));
  expect(screen.getByTestId("workspace").textContent).toBe("one");
});
