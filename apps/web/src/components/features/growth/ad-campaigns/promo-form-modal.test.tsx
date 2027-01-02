import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { PromoFormModal } from "./promo-form-modal";

const mocks = vi.hoisted(() => ({
  getInitialInviteLink: vi.fn(),
  getAllInviteLinks: vi.fn(),
  createEmoji: vi.fn(),
  startPostImport: vi.fn(),
  readPostImport: vi.fn(),
  cancelPostImport: vi.fn(),
  sendPostPreview: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getTelegramChannelInitialInviteLink: mocks.getInitialInviteLink,
    getAllTelegramChannelInviteLinks: mocks.getAllInviteLinks,
    iconsApi: { ...actual.iconsApi, createEmoji: mocks.createEmoji },
    telegramSystemBotApi: {
      connection: vi.fn().mockResolvedValue({
        connected: true,
        botUsername: null,
        currentWorkspaceId: "workspace-1",
      }),
      startPostImport: mocks.startPostImport,
      readPostImport: mocks.readPostImport,
      cancelPostImport: mocks.cancelPostImport,
      sendPostPreview: mocks.sendPostPreview,
    },
  };
});
vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => <button type="button">Select member</button>,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ iconId }: { iconId?: string | null }) => (
    <button type="button" data-testid="promo-emoji-picker">
      {iconId || "Add emoji"}
    </button>
  ),
}));
vi.mock(
  "@/components/features/telegram/telegram/telegram-post-preview",
  () => ({
    TelegramPostPreview: () => <div>Telegram preview</div>,
  }),
);
vi.mock(
  "@/components/features/telegram/telegram/telegram-post-media-upload",
  () => ({
    TelegramPostMediaUpload: () => <div>Media upload</div>,
  }),
);
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({
  TelegramTextEditor: () => (
    <div data-testid="telegram-text-editor">Standard Telegram editor</div>
  ),
}));

describe("PromoFormModal", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mocks.getInitialInviteLink.mockReset().mockResolvedValue([]);
    mocks.getAllInviteLinks.mockReset().mockResolvedValue([]);
    mocks.createEmoji
      .mockReset()
      .mockResolvedValue({ id: "emoji-icon", type: "emoji", emoji: "🧠" });
    mocks.startPostImport.mockReset().mockResolvedValue({
      workflowId: "workflow-1",
      mode: "single",
    });
    mocks.readPostImport.mockReset().mockResolvedValue({
      ready: true,
      mode: "single",
      status: "COMPLETED",
      drafts: [
        {
          title: "🔷 Imported promo",
          text: "Headline 🔷 then body",
          imageUrls: [],
          buttonRows: [],
        },
      ],
    });
    mocks.cancelPostImport.mockReset().mockResolvedValue({
      workflowId: "workflow-1",
      mode: "single",
      status: "CANCELLED",
    });
    mocks.sendPostPreview.mockReset().mockResolvedValue({ status: "SENT" });
  });

  it("restores an unfinished promo from the canonical draft picker", async () => {
    window.localStorage.setItem(
      "ads:promo:draft:default",
      JSON.stringify({
        version: 3,
        drafts: [
          {
            id: "promo-draft",
            createdAt: "2026-09-15T10:00:00.000Z",
            updatedAt: "2026-09-15T11:00:00.000Z",
            schemaVersion: 1,
            form: {
              iconId: null,
              assignedMemberId: null,
              channelId: "",
              inviteLinkId: "",
              title: "Restored promo",
              post: {
                text: "Saved promo body",
                imageUrls: [],
                mediaItems: [],
                buttonRows: [],
              },
            },
          },
        ],
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <PromoFormModal
          open
          title="Create Promo"
          channels={[]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(
      (
        await screen.findAllByRole("button", {
          name: "Continue draft Restored promo",
        })
      )[0],
    );
    expect(screen.getByPlaceholderText("Promo title")).toHaveValue(
      "Restored promo",
    );
  });

  it("shows the picker instead of the form and keeps the draft on close", async () => {
    window.localStorage.setItem(
      "ads:promo:draft:default",
      JSON.stringify({
        version: 3,
        drafts: [
          {
            id: "promo-draft",
            createdAt: "2026-09-15T10:00:00.000Z",
            updatedAt: "2026-09-15T11:00:00.000Z",
            schemaVersion: 1,
            form: { title: "Kept promo", post: { text: "Body" } },
          },
        ],
      }),
    );
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PromoFormModal
          open
          title="Create Promo"
          channels={[]}
          onClose={onClose}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await screen.findByText("Saved drafts");
    expect(screen.queryByPlaceholderText("Promo title")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("ads:promo:draft:default")).toContain(
      "Kept promo",
    );
  });

  it("shows every promo field immediately and opens the creative editor for an existing promo", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <PromoFormModal
          open
          title="Create Promo"
          initial={
            {
              id: "promo-1",
              telegramChannelId: "channel-1",
              title: "Existing promo",
              text: "Preview text",
              imageUrls: [],
              mediaItems: [],
              buttonRows: [],
              status: "draft",
            } as never
          }
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Internal title")).toBeVisible();
    expect(screen.getAllByText("Channel")[0]).toBeVisible();
    expect(screen.getByText("Member")).toBeVisible();
    expect(screen.getByText("Category")).toBeVisible();
    expect(screen.queryByText("Invite link")).not.toBeInTheDocument();
    const emojiRow = screen.getByText("Emoji").parentElement?.parentElement;
    const titleRow =
      screen.getByText("Internal title").parentElement?.parentElement;
    const channelRow =
      screen.getAllByText("Channel")[0].parentElement?.parentElement;
    expect(titleRow).toBe(emojiRow);
    expect(titleRow).not.toBe(channelRow);
    expect(titleRow).toHaveClass("sm:grid-cols-[auto_minmax(0,1fr)]");
    expect(screen.getByTestId("telegram-text-editor")).toBeInTheDocument();

    expect(screen.queryByText(/invite_link/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Replace links with/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Add Telegram buttons")).not.toBeInTheDocument();
  });

  it("does not request invite links in the creation form and saves a client promo", async () => {
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoFormModal
          open
          title="Create Promo"
          defaultIsClient
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("Invite link")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Channel: No channel" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "C Channel" }));
    await userEvent.type(
      screen.getByPlaceholderText("Promo title"),
      "Client creative",
    );
    await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
    expect(mocks.getInitialInviteLink).not.toHaveBeenCalled();
    expect(mocks.getAllInviteLinks).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ isClient: true }),
    );
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("defaultInviteLinkId");
  });

  it("saves a client promo without a channel", async () => {
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoFormModal
          open
          title="Create Promo"
          defaultIsClient
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Channel")).toBeVisible();
    expect(screen.getByText("Channel").parentElement).not.toHaveTextContent("*");
    expect(screen.getByText("Internal title").parentElement).toHaveTextContent(
      "*",
    );
    await userEvent.type(
      screen.getByPlaceholderText("Promo title"),
      "Client without channel",
    );
    const create = screen.getByRole("button", { name: "Create promo" });
    expect(create).toBeEnabled();
    await userEvent.click(create);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        telegramChannelId: null,
        isClient: true,
        title: "Client without channel",
      }),
    );
  });

  it("clears the channel of an existing promo through the No channel option", async () => {
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoFormModal
          open
          title="Edit Promo"
          initial={
            {
              id: "promo-1",
              telegramChannelId: "channel-1",
              title: "Existing promo",
              text: "Text",
              status: "draft",
              isClient: true,
            } as never
          }
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Channel/ }));
    await userEvent.click(screen.getByRole("button", { name: "No channel" }));
    await userEvent.click(screen.getByRole("button", { name: "Save promo" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ telegramChannelId: null }),
    );
  });

  it("marks the own and client categories with distinct icons", async () => {
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoFormModal
          open
          title="Create Promo"
          defaultIsClient
          channels={[]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("promo-category-client-icon")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Client/ }));
    expect(screen.getByTestId("promo-category-own-icon")).toBeVisible();
    expect(screen.getAllByTestId("promo-category-client-icon")).not.toHaveLength(0);
  });

  it("prefills the promo icon from the first emoji in the post", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <PromoFormModal
          open
          title="Edit Promo"
          initial={
            {
              id: "promo-1",
              title: "Promo",
              telegramChannelId: "channel-1",
              text: "Heading without icon\nFirst 🧠 and later 🔥",
            } as never
          }
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(mocks.createEmoji).toHaveBeenCalledWith({
        emoji: "🧠",
        name: expect.any(String),
      }),
    );
  });

  it("saves legacy promos without validating their old invite link", async () => {
    const onSubmit = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <PromoFormModal
          open
          title="Edit Promo"
          initial={
            {
              id: "promo-1",
              title: "Promo",
              telegramChannelId: "channel-1",
              defaultInviteLinkId: "stale-link",
              text: "Promo text",
            } as never
          }
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Save promo" }));

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("defaultInviteLinkId");
    expect(mocks.getInitialInviteLink).not.toHaveBeenCalled();
  });

  it("sends the promo to the bot as saved, with its legacy link, without invite link selection", async () => {
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoFormModal
          open
          title="Edit Promo"
          initial={
            {
              id: "promo-1",
              title: "Legacy promo",
              telegramChannelId: null,
              isClient: true,
              defaultInviteLinkId: "old-link",
              defaultInviteLink: { id: "old-link", url: "https://t.me/+old" },
              text: "Join {{invite_link}}",
              imageUrls: [],
              buttonRows: [[{ text: "Join", url: "{{invite_link}}" }]],
            } as never
          }
          channels={[]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );

    const send = await screen.findByRole("button", {
      name: "Send promo to bot",
    });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    await waitFor(() =>
      expect(mocks.sendPostPreview).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Legacy promo",
          text: "Join https://t.me/+old",
          buttonRows: [[{ text: "Join", url: "https://t.me/+old" }]],
        }),
      ),
    );
    expect(screen.queryByText("Invite link")).not.toBeInTheDocument();
    expect(mocks.getInitialInviteLink).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("replaces every link of the promo post and saves the result", async () => {
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoFormModal
          open
          title="Edit Promo"
          initial={
            {
              id: "promo-1",
              title: "Links promo",
              telegramChannelId: null,
              isClient: true,
              text: "Read https://old.com and t.me/old",
              imageUrls: [],
              buttonRows: [
                [{ text: "Go", url: "https://old.com", style: "default" }],
              ],
              status: "draft",
            } as never
          }
          channels={[]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );
    await userEvent.type(
      screen.getByPlaceholderText("https://t.me/+invite"),
      "https://t.me/+fresh",
    );
    await userEvent.click(screen.getByRole("button", { name: "Replace link" }));
    await userEvent.click(screen.getByRole("button", { name: "Save promo" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Read https://t.me/+fresh and https://t.me/+fresh",
        buttonRows: [
          [{ text: "Go", url: "https://t.me/+fresh", style: "default" }],
        ],
      }),
    );
  });

  it("uses the imported emoji and replaces post content when another post is forwarded", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onSubmit = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <PromoFormModal
          open
          title="Create Promo"
          channels={[{ id: "channel-1", title: "Channel" } as never]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );

    const forwardButton = await screen.findByRole("button", {
      name: /Import from bot/,
    });
    await waitFor(() => expect(forwardButton).toBeEnabled());
    await userEvent.click(forwardButton);
    expect(
      screen.getByText(/Waiting for your forwarded post/),
    ).toBeInTheDocument();
    // The hook listens for focus only after its effect has run; a single early event would be
    // lost and leave the 1 s poll racing the 1 s waitFor limit.
    await waitFor(() => {
      window.dispatchEvent(new Event("focus"));
      expect(mocks.createEmoji).toHaveBeenCalledWith({
        emoji: "🔷",
        name: expect.any(String),
      });
    });
    expect(await screen.findByTestId("promo-emoji-picker")).toHaveTextContent(
      "emoji-icon",
    );
    expect(screen.getByTestId("telegram-text-editor")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Imported promo")).toBeInTheDocument();
    expect(
      screen.queryByDisplayValue("🔷 Imported promo"),
    ).not.toBeInTheDocument();

    const replacement = {
      title: "Replacement title",
      text: "Replacement body",
      imageUrls: ["https://example.com/replacement.jpg"],
      buttonRows: [[{ text: "Open", url: "https://example.com" }]],
    };
    mocks.startPostImport.mockResolvedValueOnce({ workflowId: "workflow-2", mode: "single" });
    mocks.readPostImport.mockResolvedValue({
      ready: true, mode: "single", status: "COMPLETED", drafts: [replacement],
    });
    await userEvent.click(screen.getByRole("button", { name: /Imported from bot/ }));
    await waitFor(() => {
      window.dispatchEvent(new Event("focus"));
      expect(screen.getByRole("button", { name: /Imported from bot/ })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Send promo to bot" }));
    const expected = expect.objectContaining({ ...replacement, title: "Imported promo" });
    expect(mocks.sendPostPreview).toHaveBeenCalledWith(expected);
    await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
    expect(onSubmit).toHaveBeenCalledWith(expected);
  });

  it("shows the body loader with a disabled create button while saving, and keeps the typed title after a failed save", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("nope"));
    const renderModal = (saving: boolean) => (
      <QueryClientProvider client={new QueryClient()}>
        <PromoFormModal
          open
          title="Create Promo"
          defaultIsClient
          saving={saving}
          channels={[]}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>
    );
    const { rerender } = render(renderModal(false));
    await userEvent.type(screen.getByPlaceholderText("Promo title"), "Keep me");
    await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
    expect(await screen.findByText(/Could not save the promo/)).toBeVisible();
    expect(screen.getByPlaceholderText("Promo title")).toHaveValue("Keep me");
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
    rerender(renderModal(true));
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Create promo" })).toBeDisabled();
  });
  it("blocks the whole promo window and its footer while the bot send runs", async () => {
    mocks.sendPostPreview.mockReset().mockReturnValueOnce(new Promise(() => undefined));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PromoFormModal
          open
          title="Edit Promo"
          initial={
            {
              id: "promo-1",
              title: "Locked promo",
              telegramChannelId: null,
              isClient: true,
              text: "Hello",
              imageUrls: [],
              buttonRows: [],
            } as never
          }
          channels={[]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const send = await screen.findByRole("button", { name: "Send promo to bot" });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect(screen.getByRole("button", { name: "Save promo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

});
