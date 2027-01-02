import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceSettingsPage } from "./workspace-settings-page";
import { accountApi, iconsApi, workspacesApi } from "@/lib/api";
import en from "@/i18n/locales/en/workspace-settings";
import ru from "@/i18n/locales/ru/workspace-settings";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
const appearance = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance }),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: vi.fn(), pushToast: vi.fn() }),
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
  workspacesApi: { list: vi.fn().mockResolvedValue([{ id: "w-1" }, { id: "w-2" }]), remove: vi.fn() },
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

describe.each(["v2", "classic"])("deleting the workspace in the %s design", (design) => {
  const openDialog = async () => {
    appearance.design = design;
    vi.mocked(workspacesApi.remove).mockReset();
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WorkspaceSettingsPage />
    </QueryClientProvider>);
    await screen.findByDisplayValue("Business");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    return screen.findByRole("dialog");
  };

  it("asks first, and cancelling deletes nothing", async () => {
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent("Business");
    expect(dialog).toHaveTextContent(en["common.workspace.deleteWarning"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(workspacesApi.remove).not.toHaveBeenCalled();
  });

  it("deletes only after confirming; a failure keeps the dialog open for a retry", async () => {
    const dialog = await openDialog();
    vi.mocked(workspacesApi.remove).mockRejectedValueOnce(new Error("no"));
    const confirm = () => within(dialog).getByRole("button", { name: "Delete workspace" });
    fireEvent.click(confirm());
    await waitFor(() => expect(workspacesApi.remove).toHaveBeenCalledTimes(1));
    expect(vi.mocked(workspacesApi.remove).mock.calls[0][0]).toBe("w-1");
    await waitFor(() => expect(confirm()).toBeEnabled());
    expect(dialog).toBeInTheDocument();
    vi.mocked(workspacesApi.remove).mockResolvedValueOnce({ success: true } as never);
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(workspacesApi.remove).toHaveBeenCalledTimes(2);
  });
});

it("warns in both languages that ads data is deleted too and Telegram is not touched", () => {
  expect(en["common.workspace.deleteWarning"]).toMatch(/promos, ad campaigns.*cannot be undone.*in Telegram itself stay/);
  expect(ru["common.workspace.deleteWarning"]).toMatch(/промо, рекламные кампании.*нельзя отменить.*в самом Telegram останутся/);
});
