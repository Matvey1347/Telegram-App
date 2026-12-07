import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountKeys, telegramChannelKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import type { TelegramInviteLinkOperation } from "@telegram-system/shared";
import { TelegramInviteLinkCreateInline } from "./telegram-invite-link-create-inline";

const mocks = vi.hoisted(() => ({
  sources: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  admit: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  accountApi: { shell: vi.fn() },
  telegramChannelsApi: {
    inviteLinkAccounts: mocks.sources,
    listInviteLinkOperations: mocks.list,
    getInviteLinkOperation: mocks.detail,
    admitInviteLinkOperation: mocks.admit,
    cancelInviteLinkOperation: mocks.cancel,
  },
}));

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
});

const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const receipt = (clientCommandId: string, status: "SUCCESS" | "FAILED" = "SUCCESS"): TelegramInviteLinkOperation => ({
  id: "operation-1", clientCommandId, status, total: 1, completed: 1,
  createdAt: "2026-12-07T10:00:00Z", updatedAt: "2026-12-07T10:00:02Z",
  items: [{
    channelId: "channel-1", title: "October VP", status: status === "SUCCESS" ? "SUCCESS" : "UNKNOWN",
    ...(status === "SUCCESS" ? { result: { id: "created-link", name: "", url: "https://t.me/+created" } } : {}),
  }],
});
function view(onCreated = vi.fn(), activeScope = scope) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(accountKeys.shell(), { id: activeScope.actorId });
  return { client, onCreated, ...render(
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider value={{ workspaceId: activeScope.workspaceId, availableWorkspaces: [], onSwitchWorkspace: async () => {} }}>
        <TelegramInviteLinkCreateInline channelId="channel-1" open onCreated={onCreated} />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  ) };
}
function enterTitle() {
  fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), {
    target: { value: "October VP" },
  });
}
async function submit() {
  const button = screen.getByRole("button", { name: "Create invite link" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.list.mockResolvedValue([]);
  mocks.sources.mockResolvedValue([{ sourceId: "account-1", role: "OWNER", displayName: "@creator", avatarUrl: "https://cdn.test/creator.jpg" }]);
});

describe("TelegramInviteLinkCreateInline", () => {
  it.each([true, false])("uses the preferred sender and selects the persisted result (preferred available: %s)", async (preferred) => {
    const [creator] = await mocks.sources();
    mocks.sources.mockResolvedValue([
      ...(preferred ? [{ sourceId: "other", role: "ADMIN", displayName: "@other" }] : []),
      { ...creator, isPreferredInviteLinkAccount: preferred },
    ]);
    let finishRequest!: (operation: TelegramInviteLinkOperation) => void;
    mocks.admit.mockImplementationOnce(() => new Promise((resolve) => { finishRequest = resolve; }));
    const { client, onCreated } = view();
    enterTitle();
    await submit();
    await waitFor(() => expect(mocks.admit).toHaveBeenCalledOnce());
    const [requestScope, { clientCommandId, items }] = mocks.admit.mock.calls[0];
    expect(requestScope).toEqual(scope);
    expect(items).toEqual([{ channelId: "channel-1", title: "October VP", mtprotoAccountId: "account-1", requestNeeded: true }]);
    act(() => client.setQueryData(telegramChannelKeys.inviteLinkAccounts("channel-1"), []));
    await act(async () => { finishRequest(receipt(clientCommandId)); });
    expect(onCreated).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Select created link" }));
    expect(onCreated).toHaveBeenCalledWith({ id: "created-link", name: "October VP", url: "https://t.me/+created", telegramChannelId: "channel-1", creatorUsername: "creator", creatorPhotoUrl: "https://cdn.test/creator.jpg" });
  });

  it("recovers an acknowledged request after browser session storage is lost without posting again", async () => {
    mocks.admit.mockRejectedValueOnce(new Error("missing HTTP response"));
    const first = view();
    enterTitle();
    await submit();
    await screen.findByText(/Could not confirm the request/);
    const { clientCommandId } = mocks.admit.mock.calls[0][1];
    expect(localStorage.length).toBe(1);
    expect(localStorage.key(0)).not.toContain("October VP");
    expect(localStorage.getItem(localStorage.key(0)!)).toBe(clientCommandId);
    first.unmount();
    sessionStorage.clear();
    mocks.list.mockResolvedValueOnce([receipt(clientCommandId)]);
    const second = view();
    fireEvent.click(await screen.findByRole("button", { name: "Select created link" }));
    expect(second.onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "created-link" }));
    await waitFor(() => expect(localStorage.length).toBe(0));
    expect(mocks.admit).toHaveBeenCalledOnce();
  });

  it("retries the same exact command across a closed session and never treats UNKNOWN as success", async () => {
    mocks.admit.mockRejectedValueOnce(new Error("missing HTTP response"));
    const first = view();
    enterTitle();
    await submit();
    await screen.findByText(/Could not confirm the request/);
    const firstBody = mocks.admit.mock.calls[0][1];
    first.unmount();
    sessionStorage.clear();
    mocks.admit.mockResolvedValueOnce(receipt(firstBody.clientCommandId, "FAILED"));
    const second = view();
    enterTitle();
    await submit();
    expect(await screen.findByText(/Telegram's outcome is uncertain/)).toBeVisible();
    expect(mocks.admit.mock.calls[1][1]).toEqual(firstBody);
    expect(screen.queryByRole("button", { name: "Select created link" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create invite link" })).toBeDisabled();
    expect(second.onCreated).not.toHaveBeenCalled();
  });

  it("uses discrete accessible sliders for the Telegram time and user limits", () => {
    view();
    const timeSlider = screen.getByRole("slider", { name: "Invite link time limit" });
    const userSlider = screen.getByRole("slider", { name: "Invite link user limit" });
    expect(timeSlider).toHaveAttribute("aria-valuenow", "3");
    expect(userSlider).toHaveAttribute("aria-valuenow", "4");
    fireEvent.keyDown(timeSlider, { key: "ArrowLeft" });
    fireEvent.keyDown(userSlider, { key: "ArrowLeft" });
    expect(timeSlider).toHaveAttribute("aria-valuenow", "2");
    expect(userSlider).toHaveAttribute("aria-valuenow", "3");
    expect(screen.getByText("Expiry date")).toBeVisible();
    expect(screen.getByRole("spinbutton")).toHaveValue(100);
  });
});
