import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramPublicChannelImportOperation } from "@telegram-system/shared";
import { accountKeys, telegramChannelKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import { ImportChannelModal } from "./telegram-channels-import-modal";

const api = vi.hoisted(() => ({
  admitPublicChannelImport: vi.fn(),
  listPublicChannelImports: vi.fn(),
  getPublicChannelImport: vi.fn(),
  cancelPublicChannelImport: vi.fn(),
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: api,
}));

const accepted: TelegramPublicChannelImportOperation = {
  id: "batch-1",
  status: "PENDING",
  completed: 0,
  total: 2,
  items: [],
  createdAt: "2026-12-06T09:00:00Z",
  updatedAt: "2026-12-06T09:00:00Z",
};

const imported = {
  input: "@channel_one",
  status: "IMPORTED",
  channelId: "channel-1",
} as const;
const batchInput = "@Channel_One\nhttps://telegram.me/Channel_Two/";

function renderImport() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: "actor-1" });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onClose = vi.fn();
  const content = (open: boolean) => (
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: "workspace-1",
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
    invalidate,
    onClose,
    show: (open: boolean) => view.rerender(content(open)),
  };
}

function chooseBatch() {
  fireEvent.click(screen.getByRole("button", { name: "Public batch" }));
}

function enterBatch(value: string) {
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Channel titles, public links or @usernames, one per line",
    }),
    { target: { value } },
  );
}

function startBatch() {
  fireEvent.click(screen.getByRole("button", { name: "Start batch import" }));
}

describe("Public channel batch import in the catalog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    api.listPublicChannelImports.mockResolvedValue([]);
    api.admitPublicChannelImport.mockResolvedValue(accepted);
  });

  it("keeps single import as the default and validates public batch inputs before admission", async () => {
    api.admitPublicChannelImport.mockResolvedValueOnce({
      ...accepted,
      id: "single-1",
      total: 1,
    });
    renderImport();
    expect(
      screen.getByRole("button", { name: "Single channel" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByPlaceholderText(/https:\/\/t.me\/\+invite/), {
      target: { value: "Local channel title" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(api.admitPublicChannelImport).toHaveBeenCalledWith(
        { workspaceId: "workspace-1", actorId: "actor-1" },
        expect.objectContaining({
          inputs: ["Local channel title"],
          initialSync: true,
        }),
      ),
    );
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(api.listPublicChannelImports).toHaveBeenCalled();

    chooseBatch();
    enterBatch("@channel_one\n\nhttps://t.me/+example_invite");
    expect(
      screen.getByText(
        /Line 3 needs a channel title, public link or @username/,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Start batch import" }),
    ).toBeDisabled();
    enterBatch(
      Array.from({ length: 21 }, (_, index) => `@channel${index}`).join("\n"),
    );
    expect(screen.getByText("Enter at most 20 channels.")).toBeVisible();
    expect(api.admitPublicChannelImport).toHaveBeenCalledTimes(1);

    enterBatch(`${batchInput}\nCommunity news and events`);
    startBatch();
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(api.admitPublicChannelImport).toHaveBeenCalledWith(
      { workspaceId: "workspace-1", actorId: "actor-1" },
      {
        inputs: ["@channel_one", "@channel_two", "Community news and events"],
        clientCommandId: expect.stringMatching(/^\d{13}:[\da-f-]{36}$/u),
      },
    );
  });

  it("restores a partial server result after reopening and refreshes the catalog read models", async () => {
    const first = renderImport();
    chooseBatch();
    enterBatch(batchInput);
    startBatch();
    expect(await screen.findByText("Queued")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(first.onClose).toHaveBeenCalledOnce();
    first.unmount();

    api.listPublicChannelImports.mockResolvedValue([
      {
        ...accepted,
        status: "PARTIAL",
        completed: 2,
        items: [
          imported,
          {
            input: "@channel_two",
            status: "FAILED",
            error: "Channel not found",
          },
        ],
      } satisfies TelegramPublicChannelImportOperation,
    ]);
    const reopened = renderImport();
    chooseBatch();
    expect(
      await screen.findByText("@channel_two: Channel not found"),
    ).toBeVisible();
    expect(screen.getByText("Completed with errors")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open @channel_one" }),
    ).toHaveAttribute("href", "/telegram/channels/channel-1");
    for (const key of [
      telegramChannelKeys.cardLists(),
      telegramChannelKeys.lists(),
      telegramChannelKeys.selects(),
    ]) {
      expect(reopened.invalidate).toHaveBeenCalledWith({ queryKey: key });
    }
    expect(api.admitPublicChannelImport).toHaveBeenCalledOnce();
    const readsBeforeReopen = api.listPublicChannelImports.mock.calls.length;
    reopened.show(false);
    reopened.show(true);
    await waitFor(() =>
      expect(api.listPublicChannelImports).toHaveBeenCalledTimes(
        readsBeforeReopen + 1,
      ),
    );
    expect(screen.getByText("Completed with errors")).toBeVisible();
    expect(reopened.invalidate).toHaveBeenCalledTimes(3);
  });

  it("restores an imported channel while initial sync is pending and preserves it after a partial result", async () => {
    const syncing: TelegramPublicChannelImportOperation = {
      ...accepted,
      total: 1,
      initialSync: { channelId: "single-channel", stage: "INVITES", invitesProcessed: 7 },
    };
    api.listPublicChannelImports.mockResolvedValue([syncing]);
    const view = renderImport();
    expect(await screen.findByText("Loading invite links")).toBeVisible();
    expect(screen.getByText("Links processed: 7")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open imported channel" }),
    ).toHaveAttribute("href", "/telegram/channels/single-channel");
    view.unmount();
    api.listPublicChannelImports.mockResolvedValue([
      {
        ...accepted,
        total: 1,
        completed: 1,
        status: "PARTIAL",
        items: [
          {
            input: "Single title",
            status: "IMPORTED",
            channelId: "single-channel",
            initialSync: "FAILED",
          },
        ],
      },
    ]);
    renderImport();
    expect(
      await screen.findByText("Initial synchronization incomplete"),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Single title" }),
    ).toHaveAttribute("href", "/telegram/channels/single-channel");
    expect(api.admitPublicChannelImport).not.toHaveBeenCalled();
  });

  it("retries uncertain admission after remount and handles explicit expiry without resubmitting", async () => {
    api.admitPublicChannelImport
      .mockRejectedValueOnce(new Error("Offline"))
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          data: { code: "TELEGRAM_PUBLIC_CHANNEL_IMPORT_COMMAND_EXPIRED" },
        },
      });
    const first = renderImport();
    chooseBatch();
    enterBatch(batchInput);
    startBatch();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the action",
    );
    first.unmount();

    renderImport();
    chooseBatch();
    enterBatch("@channel_one\n@channel_two");
    startBatch();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The retry window expired.",
    );
    expect(api.admitPublicChannelImport).toHaveBeenCalledTimes(2);
    expect(api.admitPublicChannelImport.mock.calls[0][1].clientCommandId).toBe(
      api.admitPublicChannelImport.mock.calls[1][1].clientCommandId,
    );

    startBatch();
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(
      api.admitPublicChannelImport.mock.calls[2][1].clientCommandId,
    ).not.toBe(api.admitPublicChannelImport.mock.calls[1][1].clientCommandId);
  });

  it("reconnects a visible batch and cancels without losing completed channels", async () => {
    vi.useFakeTimers();
    const visible = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      const running: TelegramPublicChannelImportOperation = {
        ...accepted,
        status: "RUNNING",
        completed: 1,
        items: [imported],
      };
      api.listPublicChannelImports.mockResolvedValue([accepted]);
      api.getPublicChannelImport
        .mockRejectedValueOnce(new Error("Offline"))
        .mockResolvedValueOnce(running);
      api.cancelPublicChannelImport.mockResolvedValue({
        ...running,
        status: "CANCELLED",
      });
      renderImport();
      chooseBatch();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2505);
      });
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Could not refresh batch imports.",
      );
      fireEvent(window, new Event("online"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.getByText("In progress")).toBeVisible();
      fireEvent.click(
        screen.getByRole("button", { name: "Cancel batch import" }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.getByText("Cancelled")).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open @channel_one" }),
      ).toBeVisible();
      expect(api.cancelPublicChannelImport).toHaveBeenCalledWith(
        { workspaceId: "workspace-1", actorId: "actor-1" },
        accepted.id,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(api.getPublicChannelImport).toHaveBeenCalledTimes(2);
    } finally {
      visible.mockRestore();
      vi.useRealTimers();
    }
  });
});
