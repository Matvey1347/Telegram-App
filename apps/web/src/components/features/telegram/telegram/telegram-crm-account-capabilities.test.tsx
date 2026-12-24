import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramUserAccount } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { TelegramCrmAccountCapabilitiesModal } from "./telegram-crm-account-capabilities";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  getCapabilities: vi.fn(),
  updateCapabilities: vi.fn(),
  updateAccount: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  getSyncState: vi.fn(),
  initialSync: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  authApi: { me: mocks.me },
  telegramUserAccountsApi: { update: mocks.updateAccount },
}));

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({
  telegramCrmApi: {
    getAccountCapabilities: mocks.getCapabilities,
    updateAccountCapabilities: mocks.updateCapabilities,
    getSettings: mocks.getSettings,
    updateSettings: mocks.updateSettings,
    getAccountSyncState: mocks.getSyncState,
    initialSync: mocks.initialSync,
  },
}));

const account: TelegramUserAccount = {
  id: "account-1",
  label: "CRM account",
  apiId: "1",
  username: "crm_owner",
  isPremium: false,
  captionLengthMax: 1024,
  messageLengthMax: 4096,
  crmSyncEnabled: true,
  crmSendEnabled: false,
  mtprotoPublishingEnabled: true,
  status: "connected",
  isActive: true,
};

describe("TelegramCrmAccountCapabilitiesModal", () => {
  beforeEach(() => {
    mocks.me.mockReset().mockResolvedValue({
      workspace: {
        access: { isOwner: true, permissionKeys: [] },
      },
    });
    mocks.getCapabilities.mockReset().mockResolvedValue({
      accountId: account.id,
      crmSyncEnabled: true,
      crmSendEnabled: false,
      mtprotoPublishingEnabled: true,
    });
    mocks.updateCapabilities.mockReset().mockResolvedValue({
      accountId: account.id,
      crmSyncEnabled: true,
      crmSendEnabled: true,
      mtprotoPublishingEnabled: true,
    });
    mocks.getSettings.mockReset().mockResolvedValue({
      defaultCrmSenderAccountId: null,
    });
    mocks.updateSettings.mockReset();
    mocks.updateAccount.mockReset().mockResolvedValue({ ...account, isPriorityPublisher: true });
    mocks.getSyncState.mockReset().mockResolvedValue({
      initialImportStatus: "COMPLETED",
      lastMeaningfulSyncAt: null,
    });
    mocks.initialSync.mockReset();
  });

  it("disables shared account settings without management of all accounts", async () => {
    mocks.me.mockResolvedValue({ workspace: { access: { isOwner: false, permissionKeys: ["adSales.crm.view", "adSales.crm.viewAny", "adSales.crm.editAny", "mtproto.manageOwn"] } } });
    render(<QueryClientProvider client={new QueryClient()}><TelegramCrmAccountCapabilitiesModal account={account} open onClose={vi.fn()} /></QueryClientProvider>);
    await waitFor(() => expect(mocks.me).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Priority publishing account" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Default account for invite links" })).toBeDisabled();
  });

  it("lets manageAny set publication priority without CRM permissions", async () => {
    mocks.me.mockResolvedValue({ workspace: { access: { isOwner: false, permissionKeys: ["mtproto.manageAny"] } } });
    render(<QueryClientProvider client={new QueryClient()}><TelegramCrmAccountCapabilitiesModal account={account} open onClose={vi.fn()} /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Priority publishing account" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Default account for invite links" })).toBeDisabled();
  });

  it("offers publication priority without an on or off publishing toggle", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const selection = telegramChannelKeys.select({ canPostMessagesOnly: true });
    const capabilities = telegramChannelKeys.publishingCapabilities();
    client.setQueryData(selection, []);
    client.setQueryData(capabilities, []);
    render(
      <QueryClientProvider client={client}>
        <TelegramCrmAccountCapabilitiesModal account={account} open onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    const publishingToggle = await screen.findByRole("button", {
      name: "Priority publishing account",
    });
    expect(screen.queryByRole("button", { name: "CRM sync" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publishing" })).toBeNull();
    expect(publishingToggle).toHaveAttribute("aria-pressed", "false");

    await waitFor(() => expect(publishingToggle).toBeEnabled());
    fireEvent.click(publishingToggle);

    await waitFor(() =>
      expect(mocks.updateAccount).toHaveBeenCalledWith("account-1", {
        isPriorityPublisher: true,
      }),
    );
    await waitFor(() => {
      expect(client.getQueryState(selection)?.isInvalidated).toBe(true);
      expect(client.getQueryState(capabilities)?.isInvalidated).toBe(true);
    });
  });

  it("saves the invite-link default independently of publishing", async () => {
    mocks.getCapabilities.mockResolvedValue({
      accountId: account.id,
      crmSyncEnabled: true,
      crmSendEnabled: false,
      mtprotoPublishingEnabled: false,
      isPreferredInviteLinkAccount: false,
    });
    mocks.updateCapabilities.mockResolvedValue({
      accountId: account.id,
      crmSyncEnabled: true,
      crmSendEnabled: false,
      mtprotoPublishingEnabled: false,
      isPreferredInviteLinkAccount: true,
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TelegramCrmAccountCapabilitiesModal account={account} open onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("dialog", { name: "Settings · @crm_owner" })).toBeVisible();
    const toggle = screen.getByRole("button", { name: "Default account for invite links" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
    expect(mocks.updateCapabilities).toHaveBeenCalledWith(account.id, { isPreferredInviteLinkAccount: true });
  });
});
