import { webcrypto } from "node:crypto";
import { setAccessToken, clearAccessToken } from "@/lib/features/identity/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrmAccountSyncPanel } from "./crm-account-sync-panel";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  admitScheduleSync: vi.fn(),
  listScheduleSync: vi.fn(),
  detailScheduleSync: vi.fn(),
  cancelScheduleSync: vi.fn(),
  updateAccountCapabilities: vi.fn(),
  initialSync: vi.fn(),
  startOperation: vi.fn(),
  operationUpdate: vi.fn(),
  operationSucceed: vi.fn(),
  operationFail: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  telegramUserAccountsApi: { list: mocks.list },
  accountApi: { shell: vi.fn() },
}));

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({
  telegramCrmApi: {
    updateAccountCapabilities: mocks.updateAccountCapabilities,
    initialSync: mocks.initialSync,
    admitScheduleSync: mocks.admitScheduleSync,
    listScheduleSync: mocks.listScheduleSync,
    detailScheduleSync: mocks.detailScheduleSync,
    cancelScheduleSync: mocks.cancelScheduleSync,
  },
}));

vi.mock("@/hooks/use-active-api-request-scope", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/use-active-api-request-scope")
  >()),
  useActiveApiRequestScope: () => ({
    workspaceId: "fixture-workspace",
    actorId: "fixture-actor",
  }),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: mocks.startOperation }),
}));

const scheduleReceipt = (clientCommandId: string) => ({
  id: "operation",
  clientCommandId,
  accountIds: ["account-1"],
  acceptedAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:05:00Z",
  status: "SUCCESS",
  total: 2,
  checked: 2,
  failed: 0,
  stale: 0,
  cancelled: 0,
  scheduledDialogs: 1,
  updatedDialogs: 1,
  canCancel: false,
  accounts: [
    {
      accountId: "account-1",
      accountLabel: "CRM account",
      status: "SUCCESS",
      total: 2,
      checked: 2,
      failed: 0,
      stale: 0,
      cancelled: 0,
      scheduledDialogs: 1,
      updatedDialogs: 1,
      errorCode: null,
    },
  ],
});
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
    vi.stubGlobal("crypto", webcrypto);
    localStorage.clear();
    localStorage.setItem("selected-workspace-id", "fixture-workspace");
    setAccessToken(
      `fixture.${btoa(JSON.stringify({ sub: "fixture-actor" })).replace(/=+$/, "")}.unsigned`,
    );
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
    mocks.listScheduleSync.mockReset().mockResolvedValue([]);
    mocks.detailScheduleSync
      .mockReset()
      .mockResolvedValue(scheduleReceipt("fixture-command"));
    mocks.admitScheduleSync
      .mockReset()
      .mockImplementation((_scope, input) =>
        Promise.resolve(scheduleReceipt(input.clientCommandId)),
      );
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

  afterEach(() => {
    localStorage.clear();
    clearAccessToken();
    vi.unstubAllGlobals();
  });

  it("shows source settings and explains daily sync", async () => {
    renderPanel();

    expect(
      await screen.findByRole("heading", { name: "CRM source settings" }),
    ).toBeVisible();
    expect(screen.getByText(/sync automatically once a day/)).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled(),
    );
  });

  it("runs manual sync only for the saved selected accounts", async () => {
    renderPanel();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    await waitFor(() =>
      expect(mocks.initialSync).toHaveBeenCalledWith("account-1", {
        workspaceId: "fixture-workspace",
        actorId: "fixture-actor",
      }),
    );
    expect(mocks.initialSync).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mocks.admitScheduleSync).toHaveBeenCalledExactlyOnceWith(
        { workspaceId: "fixture-workspace", actorId: "fixture-actor" },
        expect.objectContaining({ accountIds: ["account-1"] }),
      ),
    );
    expect(mocks.startOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Telegram CRM sync",
        message: "Preparing the selected Telegram accounts…",
      }),
    );
    expect(mocks.operationSucceed).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("Обновление очереди принято"),
      }),
    );
    expect(
      await screen.findByText(/Проверено 2 из 2 чатов/),
    ).toBeInTheDocument();
  });

  it("finishes dialog import before admitting one durable schedule manifest", async () => {
    mocks.initialSync.mockResolvedValueOnce({
      importedConversations: 1,
      importedMessages: 1,
      exhausted: false,
      nextCursor: "next-dialog",
    });
    renderPanel();
    const sync = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(sync).toBeEnabled());
    fireEvent.click(sync);
    await waitFor(() =>
      expect(mocks.admitScheduleSync).toHaveBeenCalledTimes(1),
    );
    expect(mocks.initialSync).toHaveBeenCalledTimes(2);
  });

  it("does not continue importing or admit a schedule after a workspace switch", async () => {
    let complete!: (value: unknown) => void;
    mocks.initialSync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    renderPanel();
    const button = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(mocks.initialSync).toHaveBeenCalledTimes(1));
    localStorage.setItem("selected-workspace-id", "next-workspace");
    complete({
      importedConversations: 1,
      importedMessages: 1,
      exhausted: false,
      nextCursor: "next",
    });
    await waitFor(() => expect(mocks.operationFail).toHaveBeenCalled());
    expect(mocks.initialSync).toHaveBeenCalledTimes(1);
    expect(mocks.admitScheduleSync).not.toHaveBeenCalled();
  });

  it("recovers a schedule-only receipt after lost acknowledgement and closing the panel", async () => {
    const accepted = scheduleReceipt("fixture-command");
    mocks.admitScheduleSync.mockImplementationOnce((_scope, input) => {
      mocks.listScheduleSync.mockResolvedValue([
        { ...accepted, clientCommandId: input.clientCommandId },
      ]);
      return Promise.reject(new Error("Lost acknowledgement"));
    });
    const first = renderPanel();
    const button = await screen.findByRole("button", {
      name: "Обновить запланированные",
    });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.admitScheduleSync).toHaveBeenCalledTimes(1),
    );
    first.unmount();
    sessionStorage.clear();
    renderPanel();
    expect(
      await screen.findByText(/Проверено 2 из 2 чатов/),
    ).toBeInTheDocument();
    expect(mocks.admitScheduleSync).toHaveBeenCalledTimes(1);
    expect(mocks.initialSync).not.toHaveBeenCalled();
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
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Telegram unavailable",
    );
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(mocks.operationFail).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Conversation sync failed. You can safely retry it.",
      }),
    );
  });
});
