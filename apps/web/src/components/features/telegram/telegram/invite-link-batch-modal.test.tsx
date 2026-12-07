import { QueryClient, QueryClientProvider, keepPreviousData } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramInviteLinkOperation } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { InviteLinkBatchModal } from "./invite-link-batch-modal";

const api = vi.hoisted(() => ({
  listInviteLinkOperations: vi.fn(),
  getInviteLinkOperation: vi.fn(),
  admitInviteLinkOperation: vi.fn(),
  cancelInviteLinkOperation: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: api, accountApi: { shell: vi.fn() } }));

const channels = [
  { id: "channel-1", title: "First channel", isActive: true },
  { id: "channel-2", title: "Second channel", isActive: true },
] as TelegramChannel[];
const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const result = (command: string): TelegramInviteLinkOperation => ({
  id: "operation-1", clientCommandId: command, status: "PARTIAL", total: 2, completed: 2,
  createdAt: "2026-12-07T08:00:00Z", updatedAt: "2026-12-07T08:00:06Z",
  items: [
    { channelId: "channel-1", title: "Campaign links", status: "SUCCESS", result: { id: "link-1", name: "Campaign links", url: "https://t.me/+createdLink" } },
    { channelId: "channel-2", title: "Campaign links", status: "UNKNOWN" },
  ],
});
function view(client: QueryClient, workspaceId = scope.workspaceId) {
  return (
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider value={{ workspaceId, availableWorkspaces: [], onSwitchWorkspace: async () => {} }}>
        <InviteLinkBatchModal channels={channels} onClose={vi.fn()} />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>
  );
}
function client() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
  queryClient.setQueryData(accountKeys.shell(), { id: scope.actorId });
  return queryClient;
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  api.listInviteLinkOperations.mockResolvedValue([]);
});

describe("Batch invite link creation", () => {
  it("admits an ordered batch and restores saved partial outcomes after reopening", async () => {
    api.admitInviteLinkOperation.mockImplementation(async (_scope, { clientCommandId }) => result(clientCommandId));
    const first = render(view(client()));
    fireEvent.click(screen.getByRole("button", { name: "Select channels for invite links" }));
    fireEvent.click(await screen.findByText("Second channel"));
    fireEvent.click(screen.getByText("First channel"));
    fireEvent.change(screen.getByRole("textbox", { name: "Link name" }), { target: { value: "Campaign links" } });
    const submit = screen.getByRole("button", { name: "Create links" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText("PARTIAL · 2/2")).toBeVisible();
    expect(api.admitInviteLinkOperation).toHaveBeenCalledWith(scope, {
      clientCommandId: expect.stringMatching(/^\d+:[a-f0-9-]+$/),
      items: [
        { channelId: "channel-2", title: "Campaign links", requestNeeded: true },
        { channelId: "channel-1", title: "Campaign links", requestNeeded: true },
      ],
    });
    expect(screen.getByRole("link", { name: "Open created invite link" })).toHaveAttribute("href", "https://t.me/+createdLink");
    expect(screen.getByText(/Telegram's outcome is uncertain/)).toBeVisible();
    first.unmount();
    api.listInviteLinkOperations.mockResolvedValue([result(api.admitInviteLinkOperation.mock.calls[0][1].clientCommandId)]);
    render(view(client()));
    expect(await screen.findByText("PARTIAL · 2/2")).toBeVisible();
    expect(api.admitInviteLinkOperation).toHaveBeenCalledOnce();
  });

  it("removes the previous workspace's operation results during a scope switch", async () => {
    api.listInviteLinkOperations.mockResolvedValueOnce([result("a")]).mockImplementationOnce(() => new Promise(() => {}));
    const queryClient = client();
    const shown = render(view(queryClient));
    expect(await screen.findByText("PARTIAL · 2/2")).toBeVisible();
    shown.rerender(view(queryClient, "workspace-2"));
    expect(screen.queryByText("PARTIAL · 2/2")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open created invite link" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create links" })).toBeDisabled();
    expect(api.listInviteLinkOperations).toHaveBeenLastCalledWith({ ...scope, workspaceId: "workspace-2" }, expect.any(AbortSignal));
  });
});
