import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  CrmConversationListItem,
  CrmInboxConversationItem,
} from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramUserAccountsApi } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { getCrmInboxFacets, getCrmChatNotifications, getCrmChatPresence, listCrmInboxConversations, listCrmInboxFolders, setCrmChatNotifications, setCrmConversationTags } from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmInbox } from "./crm-inbox";
import { CrmNavigation } from "./crm-navigation";

const navigation = vi.hoisted(() => ({
  query: "",
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/ad-sales/inbox",
  useSearchParams: () => new URLSearchParams(navigation.query),
}));
vi.mock("@/lib/api", () => ({
  authApi: {
    me: vi.fn().mockResolvedValue({
      workspace: {
        id: "workspace-one",
        access: { isOwner: true, permissionKeys: [] },
      },
    }),
  },
  telegramUserAccountsApi: { list: vi.fn() },
  telegramAdSalesApi: { listSalesPage: vi.fn() },
}));
vi.mock("@/lib/features/growth/crm-inbox-api", () => ({
  listCrmInboxConversations: vi.fn(),
  listCrmInboxFolders: vi.fn(),
  getCrmInboxFacets: vi.fn(),
  getCrmChatNotifications: vi.fn(),
  getCrmChatPresence: vi.fn().mockResolvedValue({ presence: null, peerKind: "PERSON" }),
  setCrmChatNotifications: vi.fn(),
  setCrmConversationTags: vi.fn(),
}));
vi.mock("./crm-message-thread", () => ({
  CrmMessageThread: ({
    conversation,
    header,
  }: {
    conversation: { id: string };
    header: ReactNode;
  }) => (
    <div>
      {header}
      <p>Exact thread {conversation.id}</p>
    </div>
  ),
}));
vi.mock("@/components/chat/chat-details-panel", () => ({
  ChatDetailsPanel: ({
    children,
    title,
    onClose,
  }: {
    children: ReactNode;
    title: string;
    onClose: () => void;
  }) => (
    <aside aria-label={title}>
      <button onClick={onClose}>Close details</button>
      {children}
    </aside>
  ),
}));

const conversation = {
  id: "conversation-exact",
  workspaceId: "workspace-one",
  contactId: null,
  state: "ACTIVE",
  telegramCrmPeerId: "peer-one",
  mtprotoAccountId: "account-one",
  peer: {
    id: "peer-one",
    telegramUserId: "12345",
    username: "customer",
    firstName: "Customer",
    lastName: null,
    photoUrl: null,
  },
  account: { id: "account-one", label: "CRM", username: "crm", photoUrl: null },
} as CrmConversationListItem;
const listed = (id: string, title: string): CrmInboxConversationItem => ({
  id,
  workspaceId: "workspace-one",
  contact: {
    id: `client-${id}`,
    displayName: title,
    stage: "LEAD",
    nextContactAt: null,
  },
  peer: conversation.peer,
  account: conversation.account,
  state: "ACTIVE",
  lastMessageAt: "2026-10-30T12:00:00Z",
  lastInboundAt: null,
  lastOutboundAt: null,
  unreadCount: 0,
  ignoreInUnread: false,
  readState: "READ",
  lastMessage: null,
});

function renderInbox(
  conversationId: string | null = "conversation-exact",
  peerId: string | null = "peer-one",
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  const tree = (id: string | null, peer: string | null) => (
    <QueryClientProvider client={client}>
      <CrmInbox
        canManage
        canSendManual
        canViewSales
        conversationId={id}
        peerId={peer}
      />
    </QueryClientProvider>
  );
  const result = render(tree(conversationId, peerId));
  return {
    ...result,
    select: (id: string | null, peer: string | null = null) =>
      result.rerender(tree(id, peer)),
  };
}

describe("CrmInbox", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    vi.spyOn(window.history, "back").mockImplementation(() => {});

    navigation.query = "";
    vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([]);
    vi.spyOn(telegramCrmApi, "listMessages").mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
    vi.mocked(getCrmInboxFacets).mockResolvedValue({ total: 5,
      statuses: { UNCLASSIFIED: 2, INTERESTED: 1, CLOSED: 0, HUMAN_REVIEW: 1, NO_REPLY: 1, SCHEDULED: 0, VIP: 0, VP: 0 },
      tags: [{ id: "tag-one", name: "внеш", color: null, count: 2 }] });
    vi.mocked(getCrmChatNotifications).mockResolvedValue({ muteUntil: null });
    vi.mocked(listCrmInboxFolders).mockResolvedValue({ items: [], totalUnread: 0 });
    vi.spyOn(telegramCrmApi, "getConversation").mockResolvedValue(conversation);
    vi.mocked(getCrmChatPresence).mockResolvedValue({ presence: null, peerKind: "PERSON" });
    vi.spyOn(telegramCrmApi, "getContact").mockResolvedValue({
      id: "client-one",
      displayName: "Saved client",
      stage: "CUSTOMER",
      contactChannels: [],
      tags: [],
      paymentSummary: [],
      counts: { deals: 0 },
    } as never);
    vi.spyOn(telegramCrmApi, "getChatContext").mockResolvedValue({ id: "client-one", displayName: "Saved client" } as never);
    vi.mocked(telegramUserAccountsApi.list).mockResolvedValue([
      {
        id: "account-one",
        status: "connected",
        isActive: true,
        crmSendEnabled: true,
      },
    ] as never);
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  it("keeps the classic design's empty right side as it was, in any language", () => {
    render(<I18nProvider initialLocale="ru"><QueryClientProvider client={new QueryClient()}>
      <CrmInbox canManage canSendManual conversationId={null} peerId={null} />
    </QueryClientProvider></I18nProvider>);
    expect(screen.getByRole("heading", { name: "Your conversations, in one place" })).toBeInTheDocument();
    expect(screen.getByText("Choose a conversation to read or reply.")).toBeInTheDocument();
  });

  it("shows the same unread conversation count in navigation and the inbox filter", async () => {
    vi.mocked(getCrmInboxFacets).mockResolvedValue({ total: 3, unread: 2,
      statuses: { UNCLASSIFIED: 3, INTERESTED: 0, CLOSED: 0, HUMAN_REVIEW: 0, NO_REPLY: 0, SCHEDULED: 0, VIP: 0, VP: 0 }, tags: [] });
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [listed("a", "First unread"), listed("b", "Second unread")], nextCursor: null, hasMore: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <CrmNavigation canViewInbox canViewSales />
      <CrmInbox canManage canSendManual canViewSales conversationId={null} peerId={null} />
    </QueryClientProvider>);
    expect(await screen.findByRole("link", { name: /Inbox 2/ })).toContainElement(screen.getByTitle("Unread conversations"));
    expect(screen.getByRole("button", { name: /Непрочитанные 2/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Непрочитанные 2/ }));
    await waitFor(() => expect(listCrmInboxConversations).toHaveBeenCalledWith(expect.objectContaining({ filter: "UNREAD" }), null, expect.any(AbortSignal)));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
  });

  it("starts loading messages while the conversation detail is pending", async () => {
    vi.mocked(telegramCrmApi.getConversation).mockReturnValue(new Promise(() => {}));
    renderInbox();
    await waitFor(() => expect(telegramCrmApi.listMessages).toHaveBeenCalledWith("conversation-exact", null, 50, expect.any(AbortSignal)));
    expect(screen.getByText("Loading messages…")).toBeInTheDocument();
  });

  it("labels status filters and puts Saved Messages beside tags", async () => {
    renderInbox(null, null);
    const status = await screen.findByRole("button", { name: "Все 5" });
    expect(within(status).getByText("Все")).toBeInTheDocument();
    expect(within(status).getByText("5")).toBeInTheDocument();
    const saved = screen.getByRole("button", { name: "Сохранённые сообщения" });
    expect(saved).toHaveClass("!size-8", "bg-blue-600");
    expect(saved.parentElement).toContainElement(screen.getByRole("searchbox", { name: "Поиск по чатам" }));
    expect(saved.parentElement).toContainElement(screen.getByRole("button", { name: "Фильтр по тегам CRM" }));
  });

  it("shows a client status next to the full accessible conversation name", async () => {
    const title = "A very long customer name that needs to fit in the inbox list";
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [{ ...listed("chat-status", title), clientStatus: "NO_REPLY" }],
      nextCursor: null,
      hasMore: false,
    });
    renderInbox(null, null);
    const row = await screen.findByRole("option", { name: /A very long customer name.*Не ответил/ });
    expect(row.querySelector('[title="Не ответил"]')).toHaveTextContent("Не ответил");
    expect(row.querySelector('[title="Не ответил"] svg')).toBeInTheDocument();
    expect(row.querySelector('[title="Не ответил"]')?.previousElementSibling).toHaveTextContent(title);
  });

  it("filters by the CRM status and ignores Telegram folders", async () => {
    renderInbox(null, null);
    const button = screen.getByRole("button", { name: /Не ответил/ });
    await userEvent.click(button);
    await waitFor(() => expect(listCrmInboxConversations).toHaveBeenCalledWith(
      expect.objectContaining({ clientStatus: "NO_REPLY" }), null, expect.any(AbortSignal),
    ));
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(listCrmInboxFolders).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "AI Leads" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Все 5/ }));
    expect(button).toHaveAttribute("aria-pressed", "false");
  });

  it("puts VIP and VP immediately before unclassified conversations", async () => {
    renderInbox(null, null);
    await screen.findByRole("button", { name: "Без статуса 2" });
    const toolbar = screen.getByRole("group", { name: "Статусы клиентов" });
    expect(within(toolbar).getAllByRole("button").slice(1, 4).map((button) => button.getAttribute("aria-label")))
      .toEqual(["VIP 0", "ВП 0", "Без статуса 2"]);
  });

  it("keeps editing tabs open during successive tag and status writes", async () => {
    const tag = { id: "test-tag", name: "Внешний", color: null, systemKey: null, isSystem: false, assignmentMode: "MANUAL" as const };
    vi.mocked(telegramCrmApi.listTags).mockResolvedValue([tag]);
    vi.mocked(setCrmConversationTags).mockResolvedValueOnce([tag]).mockResolvedValueOnce([]);
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [{ ...listed("bot-actions", "Bot actions"), contact: null,
      peer: { ...conversation.peer, firstName: "Bot actions" } }], nextCursor: null, hasMore: false });
    const status = vi.spyOn(crmSalesWorkflowApi, "setStatus").mockResolvedValue({
      conversationId: "bot-actions", contactId: null, manualStatus: "VIP", attentionStatus: "VIP",
      canEdit: true, conversationState: "ACTIVE", nextFollowUp: null, nextContactAt: null,
      commercialOutreachAllowed: false, outreachBlockedReason: "UNLINKED",
    });
    renderInbox(null, null);
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Bot actions/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Назначить теги" }));
    const checkbox = await screen.findByRole("checkbox", { name: "Внешний" });
    await userEvent.click(checkbox);
    await waitFor(() => { expect(checkbox).toBeEnabled(); expect(checkbox).toBeChecked(); });
    await userEvent.click(checkbox);
    await waitFor(() => expect(checkbox).not.toBeChecked());
    expect(setCrmConversationTags).toHaveBeenLastCalledWith("bot-actions", []);
    await userEvent.click(screen.getByRole("menuitem", { name: "Move to status" }));
    const menu = screen.getByRole("menu", { name: "Move to status" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "VIP" }));
    await waitFor(() => expect(status).toHaveBeenCalledWith("bot-actions", { manualStatus: "VIP" }));
    expect(menu).toBeVisible();
    expect(screen.queryByRole("menu", { name: "Назначить теги" })).not.toBeInTheDocument();
  });

  it("opens the compact Archive list and returns to active conversations", async () => {
    renderInbox(null, null);
    const archive = screen.getByRole("button", { name: "Архив чатов" });
    await userEvent.click(archive);
    await waitFor(() => expect(listCrmInboxConversations).toHaveBeenCalledWith(
      expect.objectContaining({ filter: "ARCHIVED" }), null, expect.any(AbortSignal),
    ));
    const back = screen.getByRole("button", { name: "Вернуться к чатам" });
    expect(back).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(back);
    expect(screen.getByRole("button", { name: "Архив чатов" })).toHaveAttribute("aria-expanded", "false");
  });

  it("requires confirmation and removes the conversation only after Telegram confirms", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("chat-to-delete", "Chat to delete")], nextCursor: null, hasMore: false,
    });
    const remove = vi.spyOn(crmChatActionsApi, "deleteHistory").mockImplementation(async (_id, { operationId }) => ({
      operationId, status: "UNKNOWN", conversationId: "chat-to-delete",
    }));
    const check = vi.spyOn(crmChatActionsApi, "checkHistoryDeletion").mockImplementation(async (_id, operationId) => ({
      operationId, status: "CONFIRMED", conversationId: "chat-to-delete", conversationState: "IGNORED",
    }));
    renderInbox(null, null);
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Chat to delete/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete conversation" }));
    const confirmation = within(screen.getByRole("dialog", { name: "Delete conversation" }));
    expect(confirmation.getByText("Chat to delete")).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    expect(await confirmation.findByRole("checkbox", { name: "Also delete for the other person" })).toBeChecked();
    await userEvent.click(confirmation.getByRole("button", { name: "Delete conversation" }));
    expect(remove).toHaveBeenCalledWith("chat-to-delete", expect.objectContaining({ revoke: true }));
    expect(await screen.findByRole("option", { name: /Chat to delete/ })).toBeInTheDocument();
    await userEvent.click(await confirmation.findByRole("button", { name: "Check deletion result" }));
    expect(check).toHaveBeenCalledWith("chat-to-delete", remove.mock.calls[0][1].operationId);
    expect(remove).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("option", { name: /Chat to delete/ })).not.toBeInTheDocument());
    expect(await screen.findByText("Conversation deleted")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Conversation deleted")).not.toBeInTheDocument();
  });

  describe("selection mode", () => {
    const two = () => vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("c1", "First chat"), listed("c2", "Second chat")], nextCursor: null, hasMore: false,
    });

    it("enters through Edit, toggles several chats without opening them, and leaves with Escape", async () => {
      two();
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
      const [first, second] = screen.getAllByRole("checkbox");
      await userEvent.click(first);
      await userEvent.click(second);
      expect(first).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("status")).toHaveTextContent("Selected: 2");
      expect(window.history.pushState).not.toHaveBeenCalled();
      await userEvent.click(first);
      expect(first).toHaveAttribute("aria-checked", "false");
      await userEvent.keyboard("{Escape}");
      expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    });

    it("offers no bulk status, tag or archive in the classic design", async () => {
      two();
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      await userEvent.click(screen.getAllByRole("checkbox")[0]);
      for (const name of ["Status", "Tag", "Archive"]) expect(screen.queryByRole("button", { name })).toBeNull();
    });

    it("enters on a touch long press with that chat checked and a haptic tick", async () => {
      two();
      const vibrate = vi.fn(() => true);
      Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
      renderInbox(null, null);
      const row = await screen.findByRole("option", { name: /Second chat/ });
      fireEvent(row, Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType: "touch", isPrimary: true, clientX: 4, clientY: 4 }));
      await waitFor(() => expect(screen.getByRole("checkbox", { name: /Second chat/ })).toHaveAttribute("aria-checked", "true"), { timeout: 1500 });
      expect(screen.getByRole("checkbox", { name: /First chat/ })).toHaveAttribute("aria-checked", "false");
      expect(vibrate).toHaveBeenCalledWith(10);
    });

    it("deletes every selected chat through the API, keeps going after a failure and reports it", async () => {
      two();
      const remove = vi.spyOn(crmChatActionsApi, "deleteHistory").mockImplementation(async (id, { operationId }) => id === "c2"
        ? { operationId, status: "FAILED", conversationId: id }
        : { operationId, status: "CONFIRMED", conversationId: id, conversationState: "IGNORED" });
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      expect(screen.getByRole("button", { name: "Delete (0)" })).toBeDisabled();
      for (const row of screen.getAllByRole("checkbox")) await userEvent.click(row);
      await userEvent.click(screen.getByRole("button", { name: "Delete (2)" }));
      const dialog = within(screen.getByRole("dialog", { name: "Delete 2 chats" }));
      await userEvent.click(dialog.getByRole("button", { name: "Delete 2 chats" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
      expect(remove).toHaveBeenCalledWith("c1", expect.objectContaining({ revoke: true }));
      expect(new Set(remove.mock.calls.map(([, body]) => body.operationId)).size).toBe(2);
      expect(await dialog.findByRole("alert")).toHaveTextContent("Second chat");
      expect(dialog.getByRole("alert")).toHaveTextContent("failed");
    });

    it("retries only unconfirmed chats, re-checking an UNKNOWN one by its operationId instead of deleting again", async () => {
      vi.mocked(listCrmInboxConversations).mockResolvedValue({
        items: [listed("c1", "First chat"), listed("c2", "Second chat"), listed("c3", "Third chat")], nextCursor: null, hasMore: false,
      });
      let c3Attempts = 0;
      const remove = vi.spyOn(crmChatActionsApi, "deleteHistory").mockImplementation(async (id, { operationId }) => {
        if (id === "c1") return { operationId, status: "CONFIRMED", conversationId: id, conversationState: "IGNORED" };
        if (id === "c2") throw Object.assign(new Error("network"), {});
        c3Attempts += 1;
        return c3Attempts === 1 ? { operationId, status: "FAILED", conversationId: id } : { operationId, status: "CONFIRMED", conversationId: id, conversationState: "IGNORED" };
      });
      const check = vi.spyOn(crmChatActionsApi, "checkHistoryDeletion").mockImplementation(async (id, operationId) =>
        ({ operationId, status: "CONFIRMED", conversationId: id, conversationState: "IGNORED" }));
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      for (const row of screen.getAllByRole("checkbox")) await userEvent.click(row);
      await userEvent.click(screen.getByRole("button", { name: "Delete (3)" }));
      const dialog = within(screen.getByRole("dialog", { name: "Delete 3 chats" }));
      await userEvent.click(dialog.getByRole("button", { name: "Delete 3 chats" }));
      await userEvent.click(await dialog.findByRole("button", { name: "Retry unconfirmed (2)" }));
      await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
      const c2Call = remove.mock.calls.find(([id]) => id === "c2")!;
      expect(check).toHaveBeenCalledWith("c2", c2Call[1].operationId);
      expect(remove.mock.calls.filter(([id]) => id === "c1")).toHaveLength(1);
      expect(remove.mock.calls.filter(([id]) => id === "c2")).toHaveLength(1);
      expect(remove.mock.calls.filter(([id]) => id === "c3")).toHaveLength(2);
      expect(await dialog.findByText("Conversation deleted")).toBeInTheDocument();
    });

    it("keeps an UNKNOWN operationId after the dialog is closed and reuses it when reopened", async () => {
      two();
      const remove = vi.spyOn(crmChatActionsApi, "deleteHistory").mockImplementation(async (id, { operationId }) =>
        ({ operationId, status: "UNKNOWN", conversationId: id }));
      const check = vi.spyOn(crmChatActionsApi, "checkHistoryDeletion").mockImplementation(async (id, operationId) =>
        ({ operationId, status: "CONFIRMED", conversationId: id, conversationState: "IGNORED" }));
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      await userEvent.click(screen.getByRole("checkbox", { name: /First chat/ }));
      await userEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete 1 chats" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
      const firstOperation = remove.mock.calls[0][1].operationId;
      await userEvent.click(await screen.findByRole("button", { name: "Close" }));
      await userEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete 1 chats" }));
      await waitFor(() => expect(check).toHaveBeenCalledWith("c1", firstOperation));
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it("marks only the selected chats read, or all unread ones when nothing is selected", async () => {
      vi.mocked(listCrmInboxConversations).mockResolvedValue({
        items: [{ ...listed("c1", "First chat"), unreadCount: 2 }, { ...listed("c2", "Second chat"), unreadCount: 1 }, listed("c3", "Third chat")],
        nextCursor: null, hasMore: false,
      });
      const read = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({} as never);
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      await userEvent.click(screen.getByRole("button", { name: "Read all" }));
      await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      read.mockClear();
      await userEvent.click(screen.getByRole("checkbox", { name: /First chat/ }));
      await userEvent.click(screen.getByRole("button", { name: "Read" }));
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect(read).toHaveBeenCalledWith("c1");
    });

    it("leaves selection when the filter changes", async () => {
      two();
      renderInbox(null, null);
      await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
      await userEvent.click(screen.getByRole("button", { name: /^Непрочитанные/ }));
      await waitFor(() => expect(screen.queryAllByRole("checkbox")).toHaveLength(0));
    });
  });

  it("labels a Telegram bot in the header and hides the delete-for-everyone checkbox", async () => {
    vi.mocked(getCrmChatPresence).mockResolvedValue({ presence: null, peerKind: "BOT" });
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("conversation-exact", "News feed")], nextCursor: null, hasMore: false,
    });
    const remove = vi.spyOn(crmChatActionsApi, "deleteHistory").mockImplementation(async (_id, { operationId }) => ({
      operationId, status: "CONFIRMED", conversationId: "conversation-exact", conversationState: "IGNORED",
    }));
    renderInbox();
    expect(await screen.findByText("Bot", { exact: true })).toBeInTheDocument();
    fireEvent.contextMenu(await screen.findByRole("option", { name: /News feed/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete conversation" }));
    const confirmation = within(screen.getByRole("dialog", { name: "Delete conversation" }));
    expect(confirmation.queryByRole("checkbox")).not.toBeInTheDocument();
    await userEvent.click(confirmation.getByRole("button", { name: "Delete conversation" }));
    expect(remove).toHaveBeenCalledWith("conversation-exact", expect.objectContaining({ revoke: false }));
    expect(await screen.findByText("Conversation deleted")).toBeInTheDocument();
  });

  it("does not delete until Telegram identifies the chat type", async () => {
    vi.mocked(getCrmChatPresence).mockResolvedValue({ presence: null, peerKind: null });
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("unknown-chat", "Unknown profile")], nextCursor: null, hasMore: false,
    });
    const remove = vi.spyOn(crmChatActionsApi, "deleteHistory");
    renderInbox(null, null);
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Unknown profile/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete conversation" }));
    const confirmation = within(screen.getByRole("dialog", { name: "Delete conversation" }));
    expect(await confirmation.findByRole("alert")).toHaveTextContent("Telegram could not verify");
    expect(confirmation.getByRole("button", { name: "Delete conversation" })).toBeDisabled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("does not show a status badge or move action for an archived conversation", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [{ ...listed("old-chat", "Archived customer"), state: "ARCHIVED", clientStatus: "VIP" }],
      nextCursor: null, hasMore: false,
    });
    renderInbox(null, null);
    await userEvent.click(screen.getByRole("button", { name: "Архив чатов" }));
    const row = await screen.findByRole("option", { name: /Archived customer/ });
    expect(row).not.toHaveTextContent(/VIP|Без статуса/);
    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "Вернуть из архива" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Move to status" })).not.toBeInTheDocument();
  });

  it("previews a chat through the context action without opening the conversation", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("chat-preview", "Preview contact")], nextCursor: null, hasMore: false,
    });
    renderInbox(null, null);
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Preview contact/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Предпросмотр" }));
    expect(await screen.findByRole("dialog", { name: "Preview contact" })).toBeInTheDocument();
    expect(telegramCrmApi.listMessages).toHaveBeenCalledWith("chat-preview", null, 50, expect.any(AbortSignal));
    expect(window.history.pushState).not.toHaveBeenCalled();
  });

  it("uses the exact Telegram dialog for read and mute actions", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("chat-actions", "Action contact")], nextCursor: null, hasMore: false,
    });
    const importHistory = vi.spyOn(telegramCrmApi, "importHistory").mockResolvedValue({
      conversationId: "chat-actions", imported: 0, scanned: 1, exhausted: false, nextBeforeTelegramMessageId: 11,
    });
    const mark = vi.spyOn(telegramCrmApi, "markConversationRead").mockResolvedValue({
      conversationId: "chat-actions", lastReadInboxTelegramMessageId: 11, readMessageCount: 1, unreadCount: 0,
    });
    vi.mocked(setCrmChatNotifications).mockResolvedValue({ muteUntil: 2_147_483_647 });
    renderInbox(null, null);
    const chat = await screen.findByRole("option", { name: /Action contact/ });
    fireEvent.contextMenu(chat);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Выключить уведомления" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Бессрочно" }));
    expect(await screen.findByRole("menuitem", { name: "Включить уведомления" })).toBeInTheDocument();
    expect(setCrmChatNotifications).toHaveBeenCalledWith("chat-actions", 2_147_483_647);
    await userEvent.click(screen.getByRole("menuitem", { name: "Отметить прочитанным" }));
    await waitFor(() => expect(mark).toHaveBeenCalledWith("chat-actions"));
    expect(importHistory).not.toHaveBeenCalled();
    expect(window.history.pushState).not.toHaveBeenCalled();
  });

  it("loads an exact authorized deep link even when the mounted first list page is empty", async () => {
    renderInbox();
    expect(
      await screen.findByText("Exact thread conversation-exact"),
    ).toBeInTheDocument();
    expect(telegramCrmApi.getConversation).toHaveBeenCalledWith(
      "conversation-exact",
      expect.any(AbortSignal),
    );
    expect(listCrmInboxConversations).toHaveBeenCalledWith(
      expect.objectContaining({ filter: "ALL", limit: 100 }),
      null,
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole("searchbox", { name: "Поиск по чатам" }),
    ).toBeInTheDocument();
  });

  it("reuses a two-minute in-memory inbox list without another page request", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const key = telegramCrmKeys.inboxConversationsList({
      filter: "ALL",
      limit: 100,
    });
    client.setQueryData(
      key,
      { pages: [{ items: [listed("cached-chat", "Cached contact")], nextCursor: null, hasMore: false }], pageParams: [null] },
      { updatedAt: Date.now() - 2 * 60_000 },
    );

    renderInbox(null, null, client);

    expect(await screen.findByRole("option", { name: /Cached contact/ })).toBeInTheDocument();
    expect(listCrmInboxConversations).not.toHaveBeenCalled();
  });

  it.each(["ACTIVE", "ARCHIVED"] as const)(
    "allows authorized linked conversations in %s state",
    async (state) => {
      vi.mocked(telegramCrmApi.getConversation).mockResolvedValue({
        ...conversation,
        contactId: "client-one",
        state,
      });
      renderInbox();
      expect(
        await screen.findByText("Exact thread conversation-exact"),
      ).toBeInTheDocument();
      expect(telegramCrmApi.getContact).not.toHaveBeenCalled();
    },
  );

  it("rejects a stale peer link without rendering the thread", async () => {
    renderInbox("conversation-exact", "another-peer");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "no longer matches the selected Telegram contact",
    );
    expect(screen.queryByText(/Exact thread/u)).not.toBeInTheDocument();
  });

  it("pushes first selection, replaces later selections and returns to the list with browser back", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("chat-a", "Alice"), listed("chat-b", "Bob")],
      nextCursor: null,
      hasMore: false,
    });
    vi.mocked(telegramCrmApi.getConversation).mockImplementation(
      async (id) => ({ ...conversation, id }),
    );
    const view = renderInbox(null, null);
    await userEvent.click(await screen.findByRole("option", { name: /Alice/ }));
    expect(window.history.pushState).toHaveBeenCalledWith(
      null, "", "/ad-sales/inbox?conversationId=chat-a",
    );
    view.select("chat-a");
    await screen.findByText("Exact thread chat-a");
    await userEvent.click(screen.getByRole("option", { name: /Bob/ }));
    expect(window.history.replaceState).toHaveBeenCalledWith(
      null, "", "/ad-sales/inbox?conversationId=chat-b",
    );
    view.select("chat-b");
    await screen.findByText("Exact thread chat-b");
    await userEvent.click(
      screen.getByRole("button", { name: "Back to inbox" }),
    );
    expect(window.history.back).toHaveBeenCalledOnce();
    view.select(null);
    expect(
      screen.getByText("Your conversations, in one place"),
    ).toBeInTheDocument();
  });

  it("returns deep links to the list directly instead of leaving the CRM", async () => {
    renderInbox();
    await screen.findByText("Exact thread conversation-exact");
    await userEvent.click(
      screen.getByRole("button", { name: "Back to inbox" }),
    );
    expect(window.history.replaceState).toHaveBeenCalledWith(null, "", "/ad-sales/inbox");
    expect(window.history.back).not.toHaveBeenCalled();
  });

  it("keeps the back action inside CRM after switching away from a deep link", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({
      items: [listed("other-chat", "Other chat")],
      nextCursor: null,
      hasMore: false,
    });
    vi.mocked(telegramCrmApi.getConversation).mockImplementation(async (id) => ({ ...conversation, id }));
    const view = renderInbox();
    await userEvent.click(await screen.findByRole("option", { name: /Other chat/ }));
    view.select("other-chat");
    await userEvent.click(await screen.findByRole("button", { name: "Back to inbox" }));
    expect(window.history.replaceState).toHaveBeenLastCalledWith(null, "", "/ad-sales/inbox");
    expect(window.history.back).not.toHaveBeenCalled();
  });

  it("offers recovery for a failed list request", async () => {
    vi.mocked(listCrmInboxConversations).mockRejectedValueOnce(
      new Error("Network unavailable"),
    );
    const view = renderInbox(null, null);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить чаты",
    );
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("Чатов с такими параметрами нет."),
    ).toBeInTheDocument();
    expect(listCrmInboxConversations).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("loads real client data only after details opens and closes through browser back", async () => {
    vi.mocked(telegramCrmApi.getConversation).mockResolvedValue({
      ...conversation,
      contactId: "client-one",
    });
    const view = renderInbox();
    await screen.findByText("Exact thread conversation-exact");
    expect(telegramCrmApi.getChatContext).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Показать данные клиента" }),
    );
    expect(window.history.pushState).toHaveBeenCalledWith(
      null, "", "/ad-sales/inbox?conversationId=conversation-exact&details=1",
    );
    navigation.query = "details=1";
    view.select("conversation-exact", "peer-one");
    expect(await screen.findByText("Saved client")).toBeInTheDocument();
    expect(telegramCrmApi.getChatContext).toHaveBeenCalledWith(
      "client-one",
      expect.any(AbortSignal),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Скрыть данные клиента" }),
    );
    expect(window.history.back).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(telegramCrmApi.getConversation).toHaveBeenCalledTimes(1),
    );
  });
});

describe("CrmInbox tab switching", () => {
  it("shows skeletons while a status tab loads and replaces them with its conversations", async () => {
    vi.mocked(getCrmInboxFacets).mockResolvedValue({ total: 5, statuses: { UNCLASSIFIED: 2, INTERESTED: 1, CLOSED: 0, HUMAN_REVIEW: 1, NO_REPLY: 1, SCHEDULED: 0, VIP: 0, VP: 0 }, tags: [] });
    vi.mocked(listCrmInboxFolders).mockResolvedValue({ items: [], totalUnread: 0 });
    vi.mocked(listCrmInboxConversations).mockImplementation(async (params) => params.filter === "UNREAD"
      ? new Promise(() => {}) : { items: [], nextCursor: null, hasMore: false });
    renderInbox(null, null);
    await screen.findByText("Чатов с такими параметрами нет.");
    await userEvent.click(await screen.findByRole("button", { name: /Непрочитанные/ }));
    expect(await screen.findByLabelText("Loading conversations")).toBeInTheDocument();
    expect(screen.queryByText("Чатов с такими параметрами нет.")).not.toBeInTheDocument();
  });
});
