import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrmAccountSyncPanel } from "./crm-account-sync-panel";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  syncTelegramSchedules: vi.fn(),
  updateAccountCapabilities: vi.fn(),
  initialSync: vi.fn(),
  startOperation: vi.fn(),
  operationUpdate: vi.fn(),
  operationSucceed: vi.fn(),
  operationFail: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  telegramUserAccountsApi: { list: mocks.list },
}));

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({
  telegramCrmApi: {
    updateAccountCapabilities: mocks.updateAccountCapabilities,
    initialSync: mocks.initialSync,
    syncTelegramSchedules: mocks.syncTelegramSchedules,
  },
}));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: mocks.startOperation }),
}));

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CrmAccountSyncPanel canEdit />
    </QueryClientProvider>,
  );
}

describe("CrmAccountSyncPanel", () => {
  beforeEach(() => {
    mocks.list.mockReset().mockResolvedValue([
      {
        id: "account-1",
        label: "CRM account",
        username: "crm_owner",
        status: "connected",
        crmSyncEnabled: true,
      },
      {
        id: "account-2",
        label: "Second account",
        username: "second_owner",
        status: "connected",
        crmSyncEnabled: false,
      },
    ]);
    mocks.updateAccountCapabilities.mockReset().mockResolvedValue({});
    mocks.syncTelegramSchedules.mockReset().mockResolvedValue({ nextCursor: null, checked: 2, failed: 0 });
    mocks.initialSync.mockReset().mockResolvedValue({
      importedConversations: 2,
      importedMessages: 3,
      exhausted: true,
      nextCursor: null,
    });
    mocks.operationUpdate.mockReset();
    mocks.operationSucceed.mockReset();
    mocks.operationFail.mockReset();
    mocks.startOperation.mockReset().mockReturnValue({
      update: mocks.operationUpdate,
      succeed: mocks.operationSucceed,
      fail: mocks.operationFail,
    });
  });

  it("shows source settings and explains daily sync", async () => {
    renderPanel();

    expect(await screen.findByRole("heading", { name: "CRM source settings" })).toBeVisible();
    expect(screen.getByText(/sync automatically once a day/)).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled());
  });

  it("runs manual sync only for the saved selected accounts", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    await waitFor(() =>
      expect(mocks.initialSync).toHaveBeenCalledWith("account-1"),
    );
    expect(mocks.initialSync).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.syncTelegramSchedules).toHaveBeenCalledExactlyOnceWith("account-1", undefined));
    expect(mocks.startOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Telegram CRM sync",
        message: "Preparing the selected Telegram accounts…",
      }),
    );
    expect(mocks.operationUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("Проверено чатов 2"),
      }),
    );
    expect(mocks.operationSucceed).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("Проверено 2 чатов"),
      }),
    );
  });

  it("continues importing dialogs before scanning every schedule page", async () => {
    mocks.initialSync.mockResolvedValueOnce({
      importedConversations: 1,
      importedMessages: 1,
      exhausted: false,
      nextCursor: "next-dialog",
    });
    mocks.syncTelegramSchedules
      .mockResolvedValueOnce({ nextCursor: "next-chat", checked: 12, failed: 0, scheduledDialogs: 2, updatedDialogs: 2 })
      .mockResolvedValueOnce({ nextCursor: null, checked: 4, failed: 0, scheduledDialogs: 1, updatedDialogs: 1 });
    renderPanel();
    const sync = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(sync).toBeEnabled());
    fireEvent.click(sync);

    await waitFor(() => expect(mocks.operationSucceed).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining("Проверено 16 чатов. С очередью 3. Обновлено 3."),
    })));
    expect(await screen.findByRole("status")).toHaveTextContent("Проверено 16 чатов. С очередью 3. Обновлено 3.");
    expect(mocks.initialSync).toHaveBeenCalledTimes(2);
    expect(mocks.syncTelegramSchedules).toHaveBeenLastCalledWith("account-1", "next-chat");
  });

  it("keeps CRM tags out of Telegram source settings", async () => {
    renderPanel();
    await screen.findByRole("heading", { name: "CRM source settings" });
    expect(screen.queryByText("Import tags")).not.toBeInTheDocument();
    expect(screen.queryByText("Purchase tag")).not.toBeInTheDocument();
  });

  it("keeps a visible retry-safe alert when synchronization fails", async () => {
    mocks.initialSync.mockRejectedValueOnce(new Error("Telegram unavailable"));
    renderPanel();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Telegram unavailable");
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(mocks.operationFail).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Conversation sync failed. You can safely retry it.",
      }),
    );
  });
});
