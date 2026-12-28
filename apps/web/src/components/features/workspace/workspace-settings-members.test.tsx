import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WorkspaceSettingsPage } from "./workspace-settings-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: "v2" } }),
}));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
  useOptionalI18n: () => null,
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ startOperation: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { name: "Business", role: "owner" } }) }));
vi.mock("@/components/features/workspace/workspace-selector-settings", () => ({ WorkspaceSelectorSettings: () => null }));
vi.mock("@/components/ui/timezone-select", () => ({ TimezoneSelect: () => null }));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));
vi.mock("@/lib/api", () => ({
  authApi: { me: vi.fn().mockResolvedValue({ workspace: { id: "w-1", name: "Business", role: "owner" } }) },
  accountApi: { updateWorkspace: vi.fn() },
  workspacesApi: { list: vi.fn().mockResolvedValue([]), remove: vi.fn() },
  workspaceMembersApi: {
    list: vi.fn().mockResolvedValue([
      { id: "m-1", role: "owner", isCurrentUser: true, isHidden: false,
        user: { name: "Alice", email: "alice@example.com" }, assignedTelegramUserAccounts: [] },
    ]),
  },
  memberFinanceApi: { summaries: vi.fn().mockResolvedValue([]) },
  telegramUserAccountsApi: { list: vi.fn() },
  accountsApi: { list: vi.fn() },
}));

it("shows the member card on the settings page at once, even with no investors", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceSettingsPage />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("alice@example.com")).toBeInTheDocument();
});
