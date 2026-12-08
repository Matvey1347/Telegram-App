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
}));

vi.mock("@/lib/api", () => ({
  telegramUserAccountsApi: { list: mocks.list },
  accountApi: { shell: vi.fn() },
}));

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({
  telegramCrmApi: {
    updateAccountCapabilities: mocks.updateAccountCapabilities,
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
  useAppToast: () => ({ startOperation: vi.fn() }),
}));

const scheduleReceipt = (clientCommandId: string, mode = "SCHEDULES") => ({
  mode,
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
      initialPhase: mode === "FULL" ? "COMPLETE" : null,
      scannedDialogs: mode === "FULL" ? 2 : 0,
      importedPeers: mode === "FULL" ? 2 : 0,
      importedConversations: mode === "FULL" ? 2 : 0,
      importedMessages: mode === "FULL" ? 3 : 0,
      historyFailures: 0,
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
        Promise.resolve(scheduleReceipt(input.clientCommandId, input.mode)),
      );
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

  it("admits one full command for the selected accounts and shows persisted import results", async () => {
    renderPanel();
    const button = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.admitScheduleSync).toHaveBeenCalledExactlyOnceWith(
        { workspaceId: "fixture-workspace", actorId: "fixture-actor" },
        expect.objectContaining({ accountIds: ["account-1"], mode: "FULL" }),
      ),
    );
    expect(
      await screen.findByText(/Импортировано чатов: 2, сообщений: 3/),
    ).toBeInTheDocument();
  });

  it("does not admit the full command if the workspace switches during a pending settings save", async () => {
    let complete!: (value: unknown) => void;
    mocks.updateAccountCapabilities.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    renderPanel();
    const trigger = await screen.findByRole("button", {
      name: "MTProto accounts",
    });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("@second_owner"));
    const button = await screen.findByRole("button", { name: "Save and sync" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.updateAccountCapabilities).toHaveBeenCalledTimes(1),
    );
    localStorage.setItem("selected-workspace-id", "next-workspace");
    complete({});
    await screen.findByRole("alert");
    expect(mocks.admitScheduleSync).not.toHaveBeenCalled();
  });

  it("recovers a full operation after tab close and lost acknowledgement", async () => {
    mocks.admitScheduleSync.mockImplementationOnce((_scope, input) => {
      const accepted = scheduleReceipt(input.clientCommandId, "FULL");
      mocks.listScheduleSync.mockResolvedValue([accepted]);
      mocks.detailScheduleSync.mockResolvedValue(accepted);
      return Promise.reject(new Error("Lost acknowledgement"));
    });
    const first = renderPanel();
    const button = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.admitScheduleSync).toHaveBeenCalledTimes(1),
    );
    first.unmount();
    sessionStorage.clear();
    renderPanel();
    expect(
      await screen.findByText(/Импортировано чатов: 2, сообщений: 3/),
    ).toBeInTheDocument();
    expect(mocks.admitScheduleSync).toHaveBeenCalledTimes(1);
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
  });

  it("keeps CRM tags out of Telegram source settings", async () => {
    renderPanel();
    await screen.findByRole("heading", { name: "CRM source settings" });
    expect(screen.queryByText("Import tags")).not.toBeInTheDocument();
    expect(screen.queryByText("Purchase tag")).not.toBeInTheDocument();
  });

  it("keeps visible recovery status when admission is uncertain", async () => {
    mocks.admitScheduleSync.mockRejectedValueOnce(
      new Error("Telegram unavailable"),
    );
    renderPanel();
    const button = await screen.findByRole("button", { name: "Sync now" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(
      await screen.findByText(/Не удалось подтвердить операцию/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Проверить статус" }),
    ).toBeInTheDocument();
  });
});
