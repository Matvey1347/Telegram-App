import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceSettingsPage } from "./workspace-settings-page";
import { accountApi, iconsApi } from "@/lib/api";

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
      workspace: { id: "w-1", name: "Business", role: "owner", timezone: "Europe/Kyiv", avatarIcon: { id: "old" }, avatarPresentation: { type: "unicode", value: "🤝" } },
    }),
  },
  accountApi: { updateWorkspace: vi.fn() },
  workspacesApi: { list: vi.fn().mockResolvedValue([]), remove: vi.fn() },
  iconsApi: {
    list: vi.fn().mockResolvedValue([]),
    createEmoji: vi.fn().mockResolvedValue({ id: "new", type: "emoji", name: "grinning face", emoji: "😀" }),
    get: vi.fn().mockResolvedValue({ id: "new", type: "emoji", name: "grinning face", emoji: "😀" }),
  },
}));

describe("WorkspaceSettingsPage in the new design", () => {
  it("keeps emoji and name together and waits for emoji before saving", async () => {
    let resolveIcon!: (value: never) => void;
    vi.mocked(iconsApi.createEmoji).mockReturnValueOnce(new Promise((resolve) => { resolveIcon = resolve; }));
    vi.mocked(accountApi.updateWorkspace).mockResolvedValueOnce({} as never);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WorkspaceSettingsPage />
    </QueryClientProvider>);
    const emoji = await screen.findByRole("button", { name: "navigation.emoji" });
    const name = await screen.findByDisplayValue("Business");
    expect(emoji.closest(".nx-icon-name-field")).toContainElement(name);
    fireEvent.click(emoji);
    fireEvent.click(await screen.findByTitle("grinning face"));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await act(async () => resolveIcon({ id: "new", type: "emoji", name: "grinning face", emoji: "😀" } as never));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(accountApi.updateWorkspace).toHaveBeenCalledWith(expect.objectContaining({ avatarIconId: "new" }), expect.anything()));
  });
  it("shows the selected emoji before saving and restores it when leaving without saving", async () => {
    localStorage.clear();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(<QueryClientProvider client={client}>
      <WorkspaceSettingsPage />
    </QueryClientProvider>);
    const button = await screen.findByRole("button", { name: "navigation.emoji" });
    await waitFor(() => expect(button).toHaveTextContent("🤝"));
    fireEvent.click(button);
    fireEvent.click(await screen.findByTitle("grinning face"));
    await waitFor(() => expect(screen.queryByTitle("grinning face")).not.toBeInTheDocument());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await waitFor(() => expect(button).toHaveTextContent("😀"));
    expect(screen.getByDisplayValue("Business")).toBeInTheDocument();
    unmount();
    render(<QueryClientProvider client={client}><WorkspaceSettingsPage /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: "navigation.emoji" })).toHaveTextContent("🤝"));
  });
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
