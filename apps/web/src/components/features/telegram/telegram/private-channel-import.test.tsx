import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import axios, { AxiosError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramPrivateChannelImportOperation } from "@telegram-system/shared";
import {
  createTelegramPrivateChannelImportApi,
  PRIVATE_IMPORT_COMMAND_EXPIRED,
  PrivateChannelImportRequestError,
} from "@/lib/features/telegram/telegram-private-channel-import-api";
import { accountKeys, telegramChannelKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import { ImportChannelModal } from "./telegram-channels-import-modal";

const api = vi.hoisted(() => ({
  admitPublicChannelImport: vi.fn(),
  listPublicChannelImports: vi.fn(),
  getPublicChannelImport: vi.fn(),
  admitPrivateChannelImport: vi.fn(),
  listPrivateChannelImports: vi.fn(),
  getPrivateChannelImport: vi.fn(),
  cancelPrivateChannelImport: vi.fn(),
  checkPrivateChannelImport: vi.fn(),
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: api,
}));

const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const queued: TelegramPrivateChannelImportOperation = {
  id: "private-operation-1",
  status: "PENDING",
  canCancel: true,
  createdAt: "2026-12-06T09:00:00Z",
  updatedAt: "2026-12-06T09:00:00Z",
};

function renderImport() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: scope.actorId });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onClose = vi.fn();
  const content = (open: boolean) => (
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: scope.workspaceId,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => {},
        }}
      >
        <ImportChannelModal open={open} onClose={onClose} />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>
  );
  const view = renderWithI18n(content(true));
  return {
    ...view,
    client,
    invalidate,
    onClose,
    show: (open: boolean) => view.rerender(content(open)),
  };
}

const choosePrivate = () =>
  fireEvent.click(screen.getByRole("button", { name: "Private invite" }));
const privateInput = () =>
  screen.getByRole("textbox", { name: "Private invite link" });
const enterInvite = (value: string) =>
  fireEvent.change(privateInput(), { target: { value } });
const startImport = () =>
  fireEvent.click(
    screen.getByRole("button", { name: "Import private channel" }),
  );

describe("Private channel import in the catalog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
    api.listPublicChannelImports.mockResolvedValue([]);
    api.admitPublicChannelImport.mockResolvedValue({
      id: "public-operation",
      status: "PENDING",
      total: 1,
      completed: 0,
      items: [],
      createdAt: queued.createdAt,
      updatedAt: queued.updatedAt,
    });
    api.listPrivateChannelImports.mockResolvedValue([]);
    api.admitPrivateChannelImport.mockResolvedValue(queued);
  });

  it("moves a pasted invite from the default single form and submits it only on confirmation", async () => {
    renderImport();
    const clipboard = "https://telegram.me/joinchat/FIxture_1/";
    fireEvent.paste(screen.getByPlaceholderText(/https:\/\/t.me\/\+invite/), {
      clipboardData: { getData: () => clipboard },
    });
    expect(
      screen.getByRole("button", { name: "Private invite" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(privateInput()).toHaveValue(clipboard);
    expect(api.admitPublicChannelImport).not.toHaveBeenCalled();
    expect(api.admitPrivateChannelImport).not.toHaveBeenCalled();

    startImport();
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(privateInput()).toHaveValue("");
    expect(api.admitPrivateChannelImport).toHaveBeenCalledExactlyOnceWith(
      scope,
      {
        clientCommandId: expect.stringMatching(/^\d{13}:[\da-f-]{36}$/u),
        input: "https://t.me/+FIxture_1",
        initialSync: true,
      },
    );
    expect(sessionStorage.length).toBe(0);
    expect(
      screen.queryByRole("link", { name: "Open channel" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the admitted channel and its background result visible during and after initial sync", async () => {
    const operation:TelegramPrivateChannelImportOperation={...queued,status:"RUNNING",canCancel:true,channelId:"admitted-channel",initialSync:{channelId:"admitted-channel",stage:"INVITES",invitesProcessed:4}};
    api.listPrivateChannelImports.mockResolvedValue([operation]);
    api.getPrivateChannelImport.mockResolvedValue(operation);
    const view=renderImport();choosePrivate();
    expect(await screen.findByText("Loading invite links")).toBeVisible();
    expect(screen.getByText("Links processed: 4")).toBeVisible();
    expect(screen.getByRole("link",{name:"Open channel"})).toHaveAttribute("href","/telegram/channels/admitted-channel");
    view.unmount();
    const partial={...queued,status:"SUCCESS" as const,canCancel:false,channelId:"admitted-channel",initialSyncResult:"FAILED" as const};
    api.listPrivateChannelImports.mockResolvedValue([partial]);api.getPrivateChannelImport.mockResolvedValue(partial);
    renderImport();choosePrivate();
    expect(await screen.findByText("Initial synchronization incomplete")).toBeVisible();
    expect(screen.getByRole("link",{name:"Open channel"})).toHaveAttribute("href","/telegram/channels/admitted-channel");
    expect(api.admitPrivateChannelImport).not.toHaveBeenCalled();
  });

  it("routes a typed private invite away from legacy admission and rejects a second link", async () => {
    const view = renderImport();
    const input = screen.getByPlaceholderText(/https:\/\/t.me\/\+invite/);
    fireEvent.change(input, { target: { value: "https://t.me/+Closed_2" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(
      await screen.findByRole("textbox", { name: "Private invite link" }),
    ).toHaveValue("https://t.me/+Closed_2");
    expect(api.admitPublicChannelImport).not.toHaveBeenCalled();
    enterInvite("https://t.me/+Closed_2 https://t.me/+Second_3");
    expect(
      screen.getByText("Enter one exact private Telegram invite link."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Import private channel" }),
    ).toBeDisabled();
    expect(api.admitPrivateChannelImport).not.toHaveBeenCalled();
    view.show(false);
    view.show(true);
    expect(privateInput()).toHaveValue("");
  });

  it("retries with the same in-memory command until expiry requires another explicit action", async () => {
    api.admitPrivateChannelImport
      .mockRejectedValueOnce(new Error("Offline"))
      .mockRejectedValueOnce(
        new PrivateChannelImportRequestError(
          409,
          PRIVATE_IMPORT_COMMAND_EXPIRED,
        ),
      );
    renderImport();
    choosePrivate();
    enterInvite("tg://join?invite=Retry_3");
    startImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the action",
    );
    startImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The retry window expired.",
    );
    expect(api.admitPrivateChannelImport).toHaveBeenCalledTimes(2);
    const command =
      api.admitPrivateChannelImport.mock.calls[0][1].clientCommandId;
    expect(api.admitPrivateChannelImport.mock.calls[1][1].clientCommandId).toBe(
      command,
    );
    expect(sessionStorage.length).toBe(0);
    startImport();
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(
      api.admitPrivateChannelImport.mock.calls[2][1].clientCommandId,
    ).not.toBe(command);
  });

  it.each([
    "https://t.me/public_channel https://t.me/+Hidden_Invite",
    "https://example.invalid/t.me/+Hidden_Invite",
    "https://t.me.example.invalid/+Hidden_Invite",
    "https://example.invalid/+Hidden_Invite",
    "https://t.me/+Hidden_Invite#fragment",
  ])(
    "rejects a malformed or embedded invite before either admission",
    async (input) => {
      renderImport();
      fireEvent.change(
        screen.getByPlaceholderText(/https:\/\/t.me\/\+invite/),
        {
          target: { value: input },
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      expect(
        await screen.findByText(
          "Enter one exact private Telegram invite link.",
        ),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Import private channel" }),
      ).toBeDisabled();
      expect(api.admitPublicChannelImport).not.toHaveBeenCalled();
      expect(api.admitPrivateChannelImport).not.toHaveBeenCalled();
    },
  );

  it.each(["News +Culture", "+ Culture Weekly"])(
    "keeps an exact title with a plus sign in single import",
    async (input) => {
      renderImport();
      fireEvent.change(
        screen.getByPlaceholderText(/https:\/\/t.me\/\+invite/),
        {
          target: { value: input },
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      await waitFor(() =>
        expect(api.admitPublicChannelImport).toHaveBeenCalledWith(
          scope,
          expect.objectContaining({ inputs: [input] }),
        ),
      );
      expect(api.admitPrivateChannelImport).not.toHaveBeenCalled();
    },
  );

  it("restores a lost admission from history and keeps approval idle until an explicit access check", async () => {
    const inviteHash = "Pending_4";
    const invite = `https://t.me/+${inviteHash}`;
    const transport = createTelegramPrivateChannelImportApi(
      axios.create({
        adapter: async (config) => {
          expect(JSON.parse(config.data)).toMatchObject({ input: invite });
          throw new AxiosError(
            `Connection interrupted for ${invite}`,
            "ERR_NETWORK",
            config,
          );
        },
      }),
      {},
    );
    api.admitPrivateChannelImport.mockImplementationOnce(
      transport.admitPrivateChannelImport,
    );
    const first = renderImport();
    choosePrivate();
    enterInvite(invite);
    startImport();
    await screen.findByRole("alert");
    const mutations = first.client
      .getMutationCache()
      .getAll()
      .map(({ state }) => state);
    expect(mutations).toHaveLength(1);
    expect(mutations[0].error).toBeInstanceOf(PrivateChannelImportRequestError);
    expect(mutations[0].error).not.toHaveProperty("config");
    expect(mutations[0].error).not.toHaveProperty("cause");
    expect(String(mutations[0].error)).not.toContain(inviteHash);
    expect(JSON.stringify(mutations)).not.toContain(inviteHash);
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(first.onClose).toHaveBeenCalledOnce();
    first.show(false);
    first.unmount();
    const waiting: TelegramPrivateChannelImportOperation = {
      ...queued,
      status: "AWAITING_APPROVAL",
      canCancel: false,
    };
    api.listPrivateChannelImports.mockResolvedValue([waiting]);
    api.checkPrivateChannelImport.mockResolvedValue({
      ...queued,
      canCancel: false,
    });
    api.getPrivateChannelImport.mockResolvedValue({
      ...queued,
      status: "SUCCESS",
      channelId: "channel-1",
      canCancel: false,
    });
    vi.useFakeTimers();
    try {
      const reopened = renderImport();
      choosePrivate();
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByText("Waiting for approval")).toBeVisible();
      expect(privateInput()).toHaveValue("");
      expect(
        screen.queryByRole("link", { name: "Open channel" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Cancel private import" }),
      ).not.toBeInTheDocument();
      expect(api.getPrivateChannelImport).not.toHaveBeenCalled();
      expect(api.checkPrivateChannelImport).not.toHaveBeenCalled();
      expect(api.admitPrivateChannelImport).toHaveBeenCalledOnce();

      fireEvent.click(screen.getByRole("button", { name: "Check access" }));
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(api.checkPrivateChannelImport).toHaveBeenCalledExactlyOnceWith(
        scope,
        queued.id,
      );
      expect(screen.getByText("Queued")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Cancel private import" }),
      ).not.toBeInTheDocument();
      await act(async () => vi.advanceTimersByTimeAsync(2505));
      expect(
        screen.getByRole("link", { name: "Open channel" }),
      ).toHaveAttribute("href", "/telegram/channels/channel-1");
      for (const key of [
        telegramChannelKeys.cardLists(),
        telegramChannelKeys.lists(),
        telegramChannelKeys.selects(),
      ]) {
        expect(reopened.invalidate).toHaveBeenCalledWith({ queryKey: key });
      }
      await act(async () => vi.advanceTimersByTimeAsync(10000));
      expect(api.getPrivateChannelImport).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels only the initial queued admission", async () => {
    api.listPrivateChannelImports.mockResolvedValue([queued]);
    api.cancelPrivateChannelImport.mockResolvedValue({
      ...queued,
      status: "CANCELLED",
      canCancel: false,
    });
    renderImport();
    choosePrivate();
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel private import" }),
    );
    await waitFor(() => expect(screen.getByText("Cancelled")).toBeVisible());
    expect(api.cancelPrivateChannelImport).toHaveBeenCalledExactlyOnceWith(
      scope,
      queued.id,
    );
    expect(
      screen.queryByRole("button", { name: "Check access" }),
    ).not.toBeInTheDocument();
  });

  it("recovers a lost check response after reconnect without issuing another check", async () => {
    api.listPrivateChannelImports.mockResolvedValue([
      { ...queued, status: "CHECK_REQUIRED", canCancel: false },
    ]);
    api.checkPrivateChannelImport.mockRejectedValueOnce(new Error("Offline"));
    renderImport();
    choosePrivate();
    fireEvent.click(
      await screen.findByRole("button", { name: "Check access" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the action",
    );
    api.listPrivateChannelImports.mockResolvedValue([
      {
        ...queued,
        status: "SUCCESS",
        channelId: "channel-2",
        canCancel: false,
        updatedAt: "2026-12-06T09:00:10Z",
      },
    ]);
    fireEvent(window, new Event("online"));
    expect(
      await screen.findByRole("link", { name: "Open channel" }),
    ).toHaveAttribute("href", "/telegram/channels/channel-2");
    expect(api.checkPrivateChannelImport).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
