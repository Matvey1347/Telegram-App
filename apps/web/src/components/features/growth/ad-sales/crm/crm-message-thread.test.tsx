import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  CrmConversationListItem,
  CrmMessageListItem,
} from "@telegram-system/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { authApi, iconsApi, telegramChannelsApi } from "@/lib/api";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { I18nProvider } from "@/providers/i18n-provider";
import commonEn from "@/i18n/locales/en/common";
import commonRu from "@/i18n/locales/ru/common";
import { CrmMessageThread } from "./crm-message-thread";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }),
}));

const conversation = {
  id: "conversation-1",
  workspaceId: "workspace-1",
  contactId: "contact-1",
  mtprotoAccountId: "account-1",
  historyExhausted: true,
  unreadCount: 0,
  account: {
    id: "account-1",
    label: "Telegram manager",
    username: "tgManage770",
    photoUrl: "https://cdn.example/manager.jpg",
  },
} as CrmConversationListItem;

const onlyMessage = {
  id: "message-1",
  workspaceId: "workspace-1",
  conversationId: conversation.id,
  telegramMessageId: "1",
  telegramMessageIdNumeric: 1,
  clientIdempotencyKey: null,
  mtprotoAccountId: conversation.mtprotoAccountId,
  direction: "INBOUND",
  origin: "TELEGRAM_SYNC",
  sentByMemberId: null,
  text: "Only saved message",
  contentMetadata: null,
  sentAt: "2026-09-06T12:00:00.000Z",
  editedAt: null,
  readState: "READ",
  deliveryState: "DELIVERED",
  createdAt: "2026-09-06T12:00:00.000Z",
  account: conversation.account,
  sentByMember: null,
} as CrmMessageListItem;

afterEach(() => vi.unstubAllGlobals());

function enterComposerText(text: string) {
  const input = screen.getByRole("textbox", { name: "Message text" });
  input.textContent = text;
  fireEvent.input(input);
}

describe("CrmMessageThread header", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    localStorage.clear();
    vi.spyOn(crmChatActionsApi, "capabilities").mockResolvedValue({ canReply: false, canEdit: false, canDelete: false, canDeleteForEveryone: false, canReact: false, canForward: false, canUpload: false, canSendVoice: false, maxUploadBytes: 10485760, voiceMimeTypes: [], reactionEmoji: [] });
    vi.spyOn(iconsApi, "list").mockResolvedValue([]);
    vi.spyOn(authApi, "me").mockResolvedValue({ user: {}, workspace: { id: "workspace-1" } } as never);
    vi.spyOn(telegramCrmApi, "listMessages").mockResolvedValue({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    vi.spyOn(telegramCrmApi, "importHistory").mockResolvedValue({ conversationId: conversation.id, imported: 0, scanned: 0, nextBeforeTelegramMessageId: null, exhausted: true });
  });

  it.each([
    ["en", commonEn, "Local manual sending is enabled"],
    ["ru", commonRu, "Локальная ручная отправка включена"],
  ] as const)("shows the local send mode in %s", async (locale, common, label) => {
    render(<QueryClientProvider client={new QueryClient()}><I18nProvider initialLocale={locale} preloadedCatalogs={{ common }}><CrmMessageThread conversation={conversation} canSendManual localManualSend /></I18nProvider></QueryClientProvider>);
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it("treats a refused transport retry as unknown and prevents another send", async () => {
    const send = vi.spyOn(telegramCrmApi, "sendLocalChatMessage").mockRejectedValue({
      response: { status: 503, data: { message: "TELEGRAM_TRANSPORT_DISABLED" } },
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><TestI18nProvider><CrmMessageThread conversation={conversation} canSendManual localManualSend /></TestI18nProvider></QueryClientProvider>);
    await screen.findByText("No messages in this conversation yet.");
    enterComposerText("Uncertain send");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText(/Send result is unknown\. Do not resend/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(send).toHaveBeenCalledOnce();
  });

  it("uses the dedicated local route when a person sends in the chat", async () => {
    const send = vi.spyOn(telegramCrmApi, "sendLocalChatMessage").mockRejectedValue(new Error("unavailable"));
    render(<QueryClientProvider client={new QueryClient()}><CrmMessageThread conversation={conversation} canSendManual localManualSend /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message text" })).toHaveAttribute("contenteditable", "true"));
    enterComposerText("Hello from the chat");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(conversation.id, expect.objectContaining({ text: "Hello from the chat" })));
  });

  it("edits a sent message inline and keeps the original composer draft on Telegram failure and confirmation", async () => {
    const sent = { ...onlyMessage, direction: "OUTBOUND" as const, text: "Sent text",
      contentMetadata: { entities: [{ type: "bold", offset: 0, length: 4 }] } };
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [sent], nextCursor: null, hasMore: false });
    vi.mocked(crmChatActionsApi.capabilities).mockResolvedValue({
      ...await vi.mocked(crmChatActionsApi.capabilities)(conversation.id), canEdit: true,
    });
    const execute = vi.spyOn(crmChatActionsApi, "execute")
      .mockResolvedValueOnce({ operationId: "failed", conversationId: conversation.id, status: "FAILED" })
      .mockResolvedValueOnce({ operationId: "saved", conversationId: conversation.id, status: "CONFIRMED" });
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><CrmMessageThread conversation={conversation} canSendManual /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message text" })).toHaveAttribute("contenteditable", "true"));
    enterComposerText("Ordinary draft");
    fireEvent.contextMenu(await screen.findByRole("article", { name: "Outgoing message" }), { clientX: 200, clientY: 200 });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message text" }).querySelector("strong")).toHaveTextContent("Sent");
    enterComposerText("Changed text");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Operation failed/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Changed text");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Ordinary draft"));
    expect(execute).toHaveBeenLastCalledWith(conversation.id, expect.objectContaining({
      kind: "EDIT", messageId: sent.id, text: "Changed text",
    }));
  });

  it("opens Telegram bold text crossing a quote as editable formatted content", async () => {
    const sent = { ...onlyMessage, direction: "OUTBOUND" as const, text: "Heading\nQuoted text",
      contentMetadata: { telegramText: true, entities: [
        { type: "bold", offset: 0, length: 19 },
        { type: "blockquote", offset: 8, length: 11 },
      ] } };
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [sent], nextCursor: null, hasMore: false });
    vi.mocked(crmChatActionsApi.capabilities).mockResolvedValue({
      ...await vi.mocked(crmChatActionsApi.capabilities)(conversation.id), canEdit: true,
    });
    const execute = vi.spyOn(crmChatActionsApi, "execute").mockResolvedValue({ operationId: "saved", conversationId: conversation.id, status: "CONFIRMED" });
    render(<QueryClientProvider client={new QueryClient()}><CrmMessageThread conversation={conversation} canSendManual /></QueryClientProvider>);
    fireEvent.contextMenu(await screen.findByRole("article", { name: "Outgoing message" }), { clientX: 200, clientY: 200 });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const editor = screen.getByRole("textbox", { name: "Message text" });
    expect(editor.querySelector("strong")).toHaveTextContent("Heading");
    const quote = editor.querySelector("[data-quote-block] strong")!;
    expect(quote).toHaveTextContent("Quoted text");
    expect(editor).not.toHaveTextContent(/\*\*|:::quote/);
    quote.textContent = "Edited quote";
    fireEvent.input(editor);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(execute).toHaveBeenCalledWith(conversation.id, expect.objectContaining({
      kind: "EDIT", messageId: sent.id, text: "**Heading**\n:::quote\n**Edited quote**\n:::",
    }));
  });

  it.each([true, false])("uses the delete-for-everyone capability and defaults eligible deletes to both participants (%s)", async (canDeleteForEveryone) => {
    const sent = { ...onlyMessage, direction: "OUTBOUND" as const };
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [sent], nextCursor: null, hasMore: false });
    vi.mocked(crmChatActionsApi.capabilities).mockResolvedValue({
      ...await vi.mocked(crmChatActionsApi.capabilities)(conversation.id), canDelete: true, canDeleteForEveryone,
    });
    const execute = vi.spyOn(crmChatActionsApi, "execute").mockResolvedValue({
      operationId: "deleted", conversationId: conversation.id, status: "CONFIRMED",
    });
    render(<QueryClientProvider client={new QueryClient()}><CrmMessageThread conversation={conversation} canSendManual /></QueryClientProvider>);
    fireEvent.contextMenu(await screen.findByRole("article", { name: "Outgoing message" }), { clientX: 200, clientY: 200 });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(screen.queryByRole("dialog", { name: "Delete message" })).not.toBeInTheDocument();
    await waitFor(() => expect(execute).toHaveBeenLastCalledWith(conversation.id, expect.objectContaining({ kind: "DELETE", revoke: canDeleteForEveryone })));
  });

  it("shows a failure when deleting a message fails", async () => {
    const sent = { ...onlyMessage, direction: "OUTBOUND" as const };
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [sent], nextCursor: null, hasMore: false });
    vi.mocked(crmChatActionsApi.capabilities).mockResolvedValue({
      ...await vi.mocked(crmChatActionsApi.capabilities)(conversation.id), canDelete: true,
    });
    vi.spyOn(crmChatActionsApi, "execute").mockResolvedValue({ operationId: "failed", conversationId: conversation.id, status: "FAILED" });
    render(<QueryClientProvider client={new QueryClient()}><CrmMessageThread conversation={conversation} canSendManual /></QueryClientProvider>);
    fireEvent.contextMenu(await screen.findByRole("article", { name: "Outgoing message" }), { clientX: 200, clientY: 200 });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Operation failed");
    expect(screen.getByText("Only saved message")).toBeInTheDocument();
  });

  it("can delete only for me when deletion for everyone is available", async () => {
    const sent = { ...onlyMessage, direction: "OUTBOUND" as const };
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [sent], nextCursor: null, hasMore: false });
    vi.mocked(crmChatActionsApi.capabilities).mockResolvedValue({
      ...await vi.mocked(crmChatActionsApi.capabilities)(conversation.id), canDelete: true, canDeleteForEveryone: true,
    });
    const execute = vi.spyOn(crmChatActionsApi, "execute").mockResolvedValue({ operationId: "deleted", conversationId: conversation.id, status: "CONFIRMED" });
    render(<QueryClientProvider client={new QueryClient()}><CrmMessageThread conversation={conversation} canSendManual /></QueryClientProvider>);
    fireEvent.contextMenu(await screen.findByRole("article", { name: "Outgoing message" }), { clientX: 200, clientY: 200 });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete for me" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(execute).toHaveBeenLastCalledWith(conversation.id, expect.objectContaining({ kind: "DELETE", revoke: false })));
  });

  it("does not repeat the MTProto account text above the messages", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <CrmMessageThread conversation={conversation} canSendManual={false} />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("No messages in this conversation yet."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Replies stay on this Telegram account."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("via @tgManage770")).not.toBeInTheDocument();
  });

  it("marks visible saved messages read without importing Telegram history", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [onlyMessage], nextCursor: null, hasMore: false });
    const markRead = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({ conversationId: conversation.id, lastReadInboxTelegramMessageId: 1, readMessageCount: 1, unreadCount: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><CrmMessageThread conversation={{ ...conversation, unreadCount: 1 }} canSendManual={false} /></QueryClientProvider>);
    await screen.findByText("Only saved message");
    await waitFor(() => expect(markRead).toHaveBeenCalledExactlyOnceWith(conversation.id, 1));
    expect(telegramCrmApi.importHistory).toHaveBeenCalledWith(conversation.id, { limit: 100, recent: true });
  });

  it("waits while the client details panel covers the chat and resumes when it closes", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [onlyMessage], nextCursor: null, hasMore: false });
    const markRead = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({ conversationId: conversation.id, lastReadInboxTelegramMessageId: 1, readMessageCount: 1, unreadCount: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const tree = (detailsOpen: boolean) => <QueryClientProvider client={client}><CrmMessageThread conversation={{ ...conversation, unreadCount: 1 }} canSendManual={false} detailsOpen={detailsOpen} /></QueryClientProvider>;
    const view = render(tree(true));
    await screen.findByText("Only saved message");
    expect(telegramCrmApi.importHistory).toHaveBeenCalledWith(conversation.id, { limit: 100, recent: true });
    expect(markRead).not.toHaveBeenCalled();
    view.rerender(tree(false));
    await waitFor(() => expect(markRead).toHaveBeenCalledExactlyOnceWith(conversation.id, 1));
  });

  it("marks the visible chat read while desktop client details are open inline", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [onlyMessage], nextCursor: null, hasMore: false });
    const markRead = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({ conversationId: conversation.id, lastReadInboxTelegramMessageId: 1, readMessageCount: 1, unreadCount: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><CrmMessageThread conversation={{ ...conversation, unreadCount: 1 }} canSendManual={false} detailsOpen /></QueryClientProvider>);
    await waitFor(() => expect(markRead).toHaveBeenCalledExactlyOnceWith(conversation.id, 1));
  });

  it("resumes reading if the open mobile details panel becomes a desktop sidebar", async () => {
    let mobile = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", () => ({ get matches() { return mobile; }, addEventListener: (_: string, callback: () => void) => listeners.add(callback), removeEventListener: (_: string, callback: () => void) => listeners.delete(callback) }));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [onlyMessage], nextCursor: null, hasMore: false });
    const markRead = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({ conversationId: conversation.id, lastReadInboxTelegramMessageId: 1, readMessageCount: 1, unreadCount: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><CrmMessageThread conversation={{ ...conversation, unreadCount: 1 }} canSendManual={false} detailsOpen /></QueryClientProvider>);
    await screen.findByText("Only saved message");
    expect(telegramCrmApi.importHistory).toHaveBeenCalledWith(conversation.id, { limit: 100, recent: true });
    expect(markRead).not.toHaveBeenCalled();
    act(() => { mobile = false; listeners.forEach((callback) => callback()); });
    await waitFor(() => expect(markRead).toHaveBeenCalledExactlyOnceWith(conversation.id, 1));
  });

  it.each([
    ["More formatting", "Done"],
  ])("waits while %s is open and resumes on close", async (openLabel, closeLabel) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [onlyMessage], nextCursor: null, hasMore: false });
    const markRead = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({ conversationId: conversation.id, lastReadInboxTelegramMessageId: 1, readMessageCount: 1, unreadCount: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const tree = (unreadCount: number) => <QueryClientProvider client={client}><TestI18nProvider><CrmMessageThread conversation={{ ...conversation, unreadCount }} canSendManual /></TestI18nProvider></QueryClientProvider>;
    const view = render(tree(0));
    await screen.findByText("Only saved message");
    expect(telegramCrmApi.importHistory).toHaveBeenCalledWith(conversation.id, { limit: 100, recent: true });
    await userEvent.click(screen.getByRole("button", { name: "Formatting" }));
    await userEvent.click(screen.getByRole("button", { name: openLabel }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    view.rerender(tree(1));
    expect(markRead).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: closeLabel }));
    await waitFor(() => expect(markRead).toHaveBeenCalledExactlyOnceWith(conversation.id, 1));
  });

  it("reserves the message viewport while the conversation is loading", () => {
    vi.spyOn(telegramCrmApi, "listMessages").mockReturnValue(
      new Promise(() => undefined),
    );
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <TestI18nProvider>
          <CrmMessageThread conversation={conversation} canSendManual />
        </TestI18nProvider>
      </QueryClientProvider>,
    );

    const loading = screen.getByText("Loading messages…");
    expect(loading.parentElement).toHaveClass("flex-1");
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Formatting" })).toBeDisabled();
  });

  it("keeps sending disabled when the first history request fails", async () => {
    vi.mocked(telegramCrmApi.listMessages).mockRejectedValue(new Error("History is unavailable"));
    const send = vi.spyOn(telegramCrmApi, "sendManualMessage");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><TestI18nProvider><CrmMessageThread conversation={conversation} canSendManual /></TestI18nProvider></QueryClientProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Messages could not be loaded");
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message text" }), { key: "Enter", ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("clears the canonical composer draft when a failed bubble retry succeeds", async () => {
    const send = vi.spyOn(telegramCrmApi, "sendManualMessage")
      .mockRejectedValueOnce({ response: { status: 429, data: { message: "Rate limited before sending" } } })
      .mockImplementationOnce(async (_id, payload) => ({
        message: { ...onlyMessage, id: "sent-retry", direction: "OUTBOUND", origin: "MANUAL", text: payload.text, clientIdempotencyKey: payload.clientIdempotencyKey, deliveryState: "SENT" },
        idempotentReplay: true,
      }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const tree = <QueryClientProvider client={client}><TestI18nProvider><CrmMessageThread conversation={conversation} canSendManual /></TestI18nProvider></QueryClientProvider>;
    const view = render(tree);
    await screen.findByText("No messages in this conversation yet.");
    enterComposerText("Retry this saved draft");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await userEvent.click(await screen.findByRole("button", { name: "Retry send" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(""));
    expect(send.mock.calls[0][1].clientIdempotencyKey).toBe(send.mock.calls[1][1].clientIdempotencyKey);
    expect(localStorage.getItem(`crm-message:${conversation.id}:${conversation.workspaceId}`)).toBeNull();
    view.unmount();
    render(tree);
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("");
  });

  it("cleans the old draft when retry finishes after switching conversations and preserves the new draft", async () => {
    let resolveRetry!: (value: Awaited<ReturnType<typeof telegramCrmApi.sendManualMessage>>) => void;
    const send = vi.spyOn(telegramCrmApi, "sendManualMessage")
      .mockRejectedValueOnce({ response: { status: 429, data: { message: "Rate limited before sending" } } })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const tree = (selected: CrmConversationListItem) => <QueryClientProvider client={client}><TestI18nProvider><CrmMessageThread conversation={selected} canSendManual /></TestI18nProvider></QueryClientProvider>;
    const view = render(tree(conversation));
    await screen.findByText("No messages in this conversation yet.");
    enterComposerText("Old chat pending retry");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await userEvent.click(await screen.findByRole("button", { name: "Retry send" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const retryKey = send.mock.calls[1][1].clientIdempotencyKey;
    const next = { ...conversation, id: "other-conversation", workspaceId: "other-workspace" };
    view.rerender(tree(next));
    await screen.findByText("No messages in this conversation yet.");
    enterComposerText("Keep the new conversation draft");
    await act(async () => resolveRetry({ message: { ...onlyMessage, id: "sent-old-retry", direction: "OUTBOUND", origin: "MANUAL", text: "Old chat pending retry", clientIdempotencyKey: retryKey, deliveryState: "SENT" }, idempotentReplay: true }));
    await waitFor(() => expect(localStorage.getItem(`crm-message:${conversation.id}:${conversation.workspaceId}`)).toBeNull());
    expect(localStorage.getItem(`crm-message:${next.id}:${next.workspaceId}`)).toContain("Keep the new conversation draft");
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Keep the new conversation draft");
    view.rerender(tree(conversation));
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("");
  });

  it("imports older history at the DB boundary only on request", async () => {
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({
      items: [
        { ...onlyMessage, id: "message-2", telegramMessageId: "2" },
        onlyMessage,
      ],
      nextCursor: null,
      hasMore: false,
    });
    const importHistory = vi
      .spyOn(telegramCrmApi, "importHistory")
      .mockResolvedValue({
        conversationId: conversation.id,
        imported: 0,
        scanned: 1,
        nextBeforeTelegramMessageId: null,
        exhausted: true,
      });
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    client.setQueryData(telegramCrmKeys.recentHistoryCheck(conversation.id), Date.now());
    render(
      <QueryClientProvider client={client}>
        <CrmMessageThread
          conversation={{ ...conversation, historyExhausted: false }}
          canSendManual={false}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findAllByText("Only saved message")).toHaveLength(2);
    expect(importHistory).not.toHaveBeenCalled();
    const loadOlder = await screen.findByRole("button", { name: "Load older messages" });
    await waitFor(() => expect(loadOlder).not.toBeDisabled());
    fireEvent.click(loadOlder);
    await waitFor(() =>
      expect(importHistory).toHaveBeenCalledWith(conversation.id, {
        limit: 51,
        beforeTelegramMessageId: undefined,
      }),
    );
  });

  it("keeps one contextual action menu for incoming and outgoing messages", async () => {
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({
      items: [
        { ...onlyMessage, id: "outbound-1", text: "First", direction: "OUTBOUND" },
        { ...onlyMessage, id: "inbound-2", text: "Second", direction: "INBOUND" },
      ],
      nextCursor: null,
      hasMore: false,
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <CrmMessageThread conversation={conversation} canSendManual={false} />
      </QueryClientProvider>,
    );

    await screen.findByText("First");
    expect(screen.queryByRole("button", { name: "Message actions" })).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole("article", { name: "Outgoing message" }));
    expect(screen.getAllByRole("menuitem", { name: "Copy text" })).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("article", { name: "Incoming message" }), { key: "F10", shiftKey: true });
    expect(screen.getAllByRole("menuitem", { name: "Copy text" })).toHaveLength(1);

  });

  it("offers reply and sends a quick reaction from the message context menu", async () => {
    vi.mocked(telegramCrmApi.listMessages).mockResolvedValue({ items: [onlyMessage], nextCursor: null, hasMore: false });
    vi.mocked(crmChatActionsApi.capabilities).mockResolvedValue({
      canReply: true, canReact: true, canEdit: false, canDelete: false, canDeleteForEveryone: false,
      canForward: false, canUpload: false, canSendVoice: false, maxUploadBytes: 0,
      voiceMimeTypes: [], reactionEmoji: ["👍"],
    });
    const execute = vi.spyOn(crmChatActionsApi, "execute").mockResolvedValue({
      status: "CONFIRMED", conversationId: conversation.id, operationId: "reaction",
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><CrmMessageThread conversation={conversation} canSendManual /></QueryClientProvider>);
    await screen.findByText("Only saved message");
    fireEvent.contextMenu(screen.getByRole("article", { name: "Incoming message" }));
    expect(await screen.findByRole("menuitem", { name: "Reply" })).toBeInTheDocument();
    const arrow = screen.getByRole("button", { name: "Choose reaction" });
    vi.spyOn(arrow, "getBoundingClientRect").mockReturnValue(new DOMRect(258, 176, 32, 32));
    await userEvent.click(arrow);
    expect(screen.getByRole("dialog", { name: "Choose reaction" })).toHaveStyle({ left: "258px", top: "216px" });
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("article", { name: "Incoming message" })).toHaveFocus();

    fireEvent.contextMenu(screen.getByRole("article", { name: "Incoming message" }));
    await userEvent.click(await screen.findByRole("button", { name: "Reaction 👍" }));
    expect(execute).toHaveBeenCalledWith(conversation.id, expect.objectContaining({
      kind: "REACTION", messageId: onlyMessage.id, emoji: "👍", operationId: expect.any(String),
    }));
    const confirmed = await screen.findByText("Telegram confirmed the action");
    expect(confirmed).toHaveAttribute("role", "status");
    expect(confirmed).toHaveClass("bg-emerald-950");
    expect(confirmed.parentElement?.parentElement).toContainElement(screen.getByRole("region", { name: "Message history" }));
    expect(screen.queryByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
  });

  it("loads workspace Premium emoji only after the CRM picker switches tabs", async () => {
    const customEmojiPacks = vi
      .spyOn(telegramChannelsApi, "customEmojiPacks")
      .mockResolvedValue({ packs: [] });
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <TestI18nProvider>
          <CrmMessageThread conversation={conversation} canSendManual />
        </TestI18nProvider>
      </QueryClientProvider>,
    );

    await screen.findByText("No messages in this conversation yet.");
    fireEvent.click(screen.getByRole("button", { name: "Formatting" }));
    fireEvent.click(screen.getByRole("button", { name: "More formatting" }));
    const editorDialog = screen.getByRole("dialog", { name: "Edit message" });
    fireEvent.click(within(editorDialog).getByRole("button", { name: "Insert emoji" }));
    expect(customEmojiPacks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Premium" }));
    await waitFor(() => expect(customEmojiPacks).toHaveBeenCalledOnce());
  });
  it("does not retry a send after a timeout and clears only after GET receipt confirmation", async () => {
    const send = vi.spyOn(telegramCrmApi, "sendManualMessage").mockRejectedValue(new Error("HTTP timeout"));
    const receipt = vi.spyOn(telegramCrmApi, "getManualSendReceipt").mockResolvedValueOnce(null).mockImplementationOnce(async (_id, key) => ({ message: { ...onlyMessage, id: "confirmed-unknown", text: "Uncertain send", direction: "OUTBOUND", origin: "MANUAL", clientIdempotencyKey: key, deliveryState: "SENT" }, idempotentReplay: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><TestI18nProvider><CrmMessageThread conversation={conversation} canSendManual /></TestI18nProvider></QueryClientProvider>);
    await screen.findByText("No messages in this conversation yet.");
    enterComposerText("Uncertain send");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText(/Send result is unknown/);
    expect(screen.queryByRole("button", { name: "Retry send" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Check send result" }));
    await waitFor(() => expect(receipt).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Uncertain send");
    await userEvent.click(screen.getByRole("button", { name: "Check send result" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(""));
    expect(send).toHaveBeenCalledOnce();
    expect(receipt.mock.calls[0][1]).toBe(send.mock.calls[0][1].clientIdempotencyKey);
  });

});
