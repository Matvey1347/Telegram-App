import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceSettingsPage } from "./workspace-settings-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: "v2" } }),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: vi.fn() }),
}));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
  useOptionalI18n: () => null,
}));
vi.mock("@/components/features/workspace/workspace-selector-settings", () => ({
  WorkspaceSelectorSettings: () => <div>workspace selector</div>,
}));
vi.mock("@/components/features/workspace/workspace-members-section", () => ({
  WorkspaceMembersSection: () => <div>member cards</div>,
}));
vi.mock("@/components/ui/timezone-select", () => ({ TimezoneSelect: () => null }));
vi.mock("@/lib/api", () => ({
  authApi: {
    me: vi.fn().mockResolvedValue({
      workspace: { id: "w-1", name: "Business", role: "owner", timezone: "Europe/Kyiv" },
    }),
  },
  accountApi: { updateWorkspace: vi.fn() },
  workspacesApi: { list: vi.fn().mockResolvedValue([]), remove: vi.fn() },
}));

describe("WorkspaceSettingsPage in the new design", () => {
  it("shows the workspace form and members on the page itself, without a row menu", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceSettingsPage />
      </QueryClientProvider>,
    );
    expect(await screen.findByDisplayValue("Business")).toBeInTheDocument();
    expect(screen.getByText("member cards")).toBeInTheDocument();
    expect(screen.queryByText("Notifications")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Team and roles" })).not.toBeInTheDocument();
  });
});
