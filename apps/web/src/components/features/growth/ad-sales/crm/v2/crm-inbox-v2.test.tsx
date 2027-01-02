import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CrmInboxConversationItem } from "@telegram-system/shared";
import { authApi } from "@/lib/api";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getCrmInboxFacets, listCrmInboxConversations, setCrmConversationArchive } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmInbox } from "../crm-inbox";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/new/ad-sales/inbox",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("@/lib/api", () => ({
  authApi: { me: vi.fn().mockResolvedValue({ workspace: { id: "workspace-one", access: { isOwner: true, permissionKeys: [] } } }) },
  telegramUserAccountsApi: { list: vi.fn() },
  telegramAdSalesApi: { listSalesPage: vi.fn() },
}));
vi.mock("@/lib/features/growth/crm-inbox-api", () => ({
  listCrmInboxConversations: vi.fn(),
  getCrmInboxFacets: vi.fn(),
  setCrmConversationArchive: vi.fn(),
}));
vi.mock("../crm-message-thread", () => ({ CrmMessageThread: () => null }));
vi.mock("../crm-inbox-conversation", () => ({ CrmInboxConversation: ({ onOpenDetails }: { onOpenDetails: () => void }) => <button onClick={onOpenDetails}>Профиль</button> }));
vi.mock("../crm-client-links", () => ({ CrmClientLinks: ({ advertiserId }: { advertiserId: string }) => <div>Настройки клиента {advertiserId}</div> }));

const chat = (id: string, title: string) => ({
  id, workspaceId: "workspace-one", contact: { id: `client-${id}`, displayName: title, stage: "LEAD", nextContactAt: null },
  peer: { id: "peer", telegramUserId: "1", username: "u", firstName: title, lastName: null, photoUrl: null },
  account: { id: "account", label: "CRM", username: "crm", photoUrl: null },
  state: "ACTIVE", lastMessageAt: "2026-10-30T12:00:00Z", lastInboundAt: null, lastOutboundAt: null,
  unreadCount: 0, ignoreInUnread: false, readState: "READ", lastMessage: null,
}) as CrmInboxConversationItem;

const requested = () => vi.mocked(listCrmInboxConversations).mock.calls.at(-1)![0];

function mount(conversationId: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (id: string | null) => <I18nProvider initialLocale="ru"><QueryClientProvider client={client}>
    <CrmInbox canManage canSendManual conversationId={id} peerId={null} />
  </QueryClientProvider></I18nProvider>;
  const view = render(tree(conversationId));
  return { ...view, select: (id: string | null) => view.rerender(tree(id)) };
}

describe("CrmInbox in the v2 design", () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authApi.me).mockResolvedValue({ workspace: { id: "workspace-one", access: { isOwner: true, permissionKeys: [] } } } as unknown as Awaited<ReturnType<typeof authApi.me>>);
    window.localStorage.clear();
    window.history.replaceState(null, "", "/new/ad-sales/inbox");
    vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([]);
    vi.mocked(getCrmInboxFacets).mockResolvedValue({ total: 534, archived: 9, unread: 21,
      statuses: { UNCLASSIFIED: 178, INTERESTED: 2, CLOSED: 1, HUMAN_REVIEW: 0, NO_REPLY: 319, SCHEDULED: 7, VIP: 0, VP: 12, LEADS: 0 }, tags: [] });
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [chat("a", "Anna")], nextCursor: "next", hasMore: true });
  });

  it("shows lead configuration on rows in the general list and tolerates older responses", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [
      { ...chat("a", "Ready"), clientStatus: "LEADS", leadConfiguration: { hasChannel: true, hasPrice: true } },
      { ...chat("b", "Missing"), clientStatus: "LEADS", leadConfiguration: { hasChannel: false, hasPrice: false } },
      { ...chat("c", "Old"), clientStatus: "LEADS" },
    ], nextCursor: null, hasMore: false });
    mount();
    expect(await screen.findByLabelText("Настроено")).toBeInTheDocument();
    expect(requested()).toMatchObject({ filter: "ALL", clientStatus: undefined });
    expect(screen.getByLabelText("Не настроено")).toBeInTheDocument();
    for (const name of ["Настроено", "Не настроено"]) {
      expect(screen.getByLabelText(name)).toHaveClass("h-3.5", "w-3.5", "shrink-0", "rounded-full");
    }
    expect(screen.getByLabelText("Настроено").querySelector("svg")).toBeInTheDocument();
    expect(screen.getByLabelText("Не настроено").querySelector("svg")).toBeNull();
    expect(screen.queryByText("Не настроено")).not.toBeInTheDocument();
    expect(within(screen.getByRole("option", { name: /Missing/ })).getByTitle("Заливы · Не настроено")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Old/ })).toBeInTheDocument();
  });

  it("opens client details with a selected conversation on desktop", () => {
    vi.stubGlobal("innerWidth", 1440);
    mount("a");
    expect(screen.getByRole("button", { name: "Закрыть панель" })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("keeps client details closed on mobile until requested", () => {
    vi.stubGlobal("innerWidth", 390);
    mount("a");
    expect(screen.queryByRole("button", { name: "Закрыть панель" })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("lets the user close the automatically opened desktop panel", () => {
    vi.stubGlobal("innerWidth", 1440);
    const view = mount("a");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть панель" }));
    view.select("a");
    expect(screen.queryByRole("button", { name: "Закрыть панель" })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("closes details after opening them on mobile and resizing to desktop", async () => {
    vi.stubGlobal("innerWidth", 390);
    const view = mount("a");
    fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
    view.select("a");
    expect(screen.getByRole("button", { name: "Закрыть панель" })).toBeInTheDocument();
    vi.stubGlobal("innerWidth", 1440);
    fireEvent(window, new Event("resize"));
    fireEvent.click(screen.getByRole("button", { name: "Закрыть панель" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("details")).toBe("0"));
    view.select("a");
    expect(screen.queryByRole("button", { name: "Закрыть панель" })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("opens on All: only chats without a status, counted and paged by the server", async () => {
    mount();
    const folders = screen.getByRole("navigation", { name: "Статусы чатов" });
    expect(await within(folders).findByRole("button", { name: "Все 534" })).toHaveAttribute("aria-pressed", "true");
    expect(within(folders).queryByRole("button", { name: /Без статуса/ })).toBeNull();
    await screen.findByRole("option", { name: /Anna/ });
    expect(requested()).toMatchObject({ filter: "ALL", clientStatus: undefined });
    // One page only: the rest loads on scroll instead of pulling every chat into the browser.
    expect(listCrmInboxConversations).toHaveBeenCalledTimes(1);
  });

  it("restores the saved folder for this workspace on the next visit", async () => {
    window.localStorage.setItem("crm-inbox-view:workspace-one", JSON.stringify({
      status: "VP", tagId: "", unread: false, archived: false, search: "",
    }));
    mount();
    await waitFor(() => expect(requested()).toMatchObject({ filter: "ALL", clientStatus: "VP" }));
    expect(await within(screen.getByRole("navigation", { name: "Статусы чатов" })).findByRole("button", { name: "ВП 12" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("saves the selected folder to that workspace", async () => {
    mount();
    await screen.findByRole("option", { name: /Anna/ });
    fireEvent.click(within(screen.getByRole("navigation", { name: "Статусы чатов" })).getByRole("button", { name: "ВП 12" }));
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem("crm-inbox-view:workspace-one") ?? "null").status).toBe("VP"));
  });

  it("lets an explicit status in the URL override the saved folder", async () => {
    window.localStorage.setItem("crm-inbox-view:workspace-one", JSON.stringify({
      status: "VP", tagId: "", unread: false, archived: false, search: "",
    }));
    window.history.replaceState(null, "", "/new/ad-sales/inbox?status=INTERESTED");
    mount();
    await waitFor(() => expect(requested()).toMatchObject({ filter: "ALL", clientStatus: "INTERESTED" }));
  });

  it("falls back to All when a remembered status no longer exists", async () => {
    window.localStorage.setItem("crm-inbox-view:workspace-one", JSON.stringify({
      status: "REMOVED_STATUS", tagId: "", unread: false, archived: false, search: "",
    }));
    mount();
    await waitFor(() => expect(requested()).toMatchObject({ filter: "ALL", clientStatus: undefined }));
  });

  it("keeps remembered folders separate between workspaces", async () => {
    window.localStorage.setItem("crm-inbox-view:workspace-one", JSON.stringify({
      status: "VP", tagId: "", unread: false, archived: false, search: "",
    }));
    vi.mocked(authApi.me).mockResolvedValue({ workspace: { id: "workspace-two", access: { isOwner: true, permissionKeys: [] } } } as unknown as Awaited<ReturnType<typeof authApi.me>>);
    mount();
    await waitFor(() => expect(requested()).toMatchObject({ filter: "ALL", clientStatus: undefined }));
    await waitFor(() => expect(window.localStorage.getItem("crm-inbox-view:workspace-two")).toContain("UNCLASSIFIED"));
  });

  it("speaks the chosen language on the empty right side", () => {
    mount();
    expect(screen.getByRole("heading", { name: "Все переписки в одном месте" })).toBeInTheDocument();
    expect(screen.getByText("Выберите чат, чтобы прочитать или ответить.")).toBeInTheDocument();
  });

  it("has no ⋯ filters window and no big Edit button", async () => {
    mount();
    await screen.findByRole("option", { name: /Anna/ });
    expect(screen.queryByRole("button", { name: "Фильтры чатов" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Изменить" })).toBeNull();
    expect(screen.getByRole("button", { name: "Изм." })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Сохранённые сообщения" })).toBeInTheDocument();
  });

  it("has no Preview in the menu of a chat", async () => {
    mount();
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Anna/ }));
    expect(await screen.findByRole("menuitem", { name: "Отметить прочитанным" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Предпросмотр" })).toBeNull();
  });

  it("offers channels and price in the chat menu only for a client in «Заливы»", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [{ ...chat("a", "Anna"), clientStatus: "VP" }], nextCursor: null, hasMore: false });
    mount();
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Anna/ }));
    expect(await screen.findByRole("menuitem", { name: "Отметить прочитанным" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Каналы и цена за заявку" })).toBeNull();
  });

  it("keeps channels and price in the menu of an archived «Заливы» chat, which comes without a live status", async () => {
    const archived = chat("a", "Anna");
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [{ ...archived, state: "ARCHIVED", contact: { ...archived.contact!, manualSalesStatus: "LEADS" } }], nextCursor: null, hasMore: false });
    mount();
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Anna/ }));
    expect(await screen.findByRole("menuitem", { name: "Каналы и цена за заявку" })).toBeInTheDocument();
  });

  it("opens the selected client's channels and price from the chat menu", async () => {
    vi.mocked(listCrmInboxConversations).mockResolvedValue({ items: [{ ...chat("a", "Anna"), clientStatus: "LEADS" }], nextCursor: null, hasMore: false });
    mount();
    fireEvent.contextMenu(await screen.findByRole("option", { name: /Anna/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Каналы и цена за заявку" }));
    expect(await screen.findByRole("dialog", { name: /Каналы и цена за заявку/ })).toHaveTextContent("Настройки клиента client-a");
    expect(new URLSearchParams(window.location.search).has("conversationId")).toBe(false);
  });

  it("switches the list with a folder and searches across every status", async () => {
    mount();
    const folder = await screen.findByRole("button", { name: "ВП 12" });
    expect(screen.queryByRole("button", { name: /VIP/ })).not.toBeInTheDocument();
    fireEvent.click(folder);
    await waitFor(() => expect(requested()).toMatchObject({ filter: "ALL", clientStatus: "VP" }));
    fireEvent.click(screen.getByRole("button", { name: "Фильтр" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Поиск" }), { target: { value: "anna" } });
    await waitFor(() => expect(requested()).toMatchObject({ search: "anna", clientStatus: undefined }));
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));
    expect(screen.getByRole("button", { name: "ВП 12" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "ВП 12" }));
    expect(screen.queryByRole("button", { name: "Убрать фильтр: Поиск: anna" })).toBeNull();
    expect(screen.getByRole("button", { name: "ВП 12" })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the Archive from a row above the list and returns to the same folder", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "ВП 12" }));
    expect(screen.getByRole("button", { name: "Архив чатов 9" }).closest(".overflow-y-auto"))
      .toContainElement(await screen.findByRole("listbox"));
    fireEvent.click(screen.getByRole("button", { name: "Архив чатов 9" }));
    await waitFor(() => expect(requested()).toMatchObject({ filter: "ARCHIVED", clientStatus: undefined }));
    fireEvent.click(screen.getByRole("button", { name: "Вернуться к чатам" }));
    expect(await screen.findByRole("button", { name: "Архив чатов 9" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ВП 12" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the chosen chats while folders change and acts on all of them at once", async () => {
    vi.mocked(listCrmInboxConversations).mockImplementation(async ({ clientStatus }) => ({
      items: [clientStatus === "VP" ? chat("v", "Vera") : chat("a", "Anna")], nextCursor: null, hasMore: false,
    }));
    vi.mocked(setCrmConversationArchive).mockResolvedValue({ state: "ARCHIVED" });
    mount();
    await screen.findByRole("option", { name: /Anna/ });
    fireEvent.click(screen.getByRole("button", { name: "Изм." }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Anna/ }));
    fireEvent.click(screen.getByRole("button", { name: "ВП 12" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Vera/ }));
    expect(screen.getByRole("status")).toHaveTextContent("Выбрано: 2");
    fireEvent.click(screen.getByRole("button", { name: "В архив" }));
    await waitFor(() => expect(vi.mocked(setCrmConversationArchive).mock.calls).toEqual([["a", true], ["v", true]]));
    await waitFor(() => expect(screen.queryAllByRole("checkbox")).toHaveLength(0));
  });

  it("after a partly failed action keeps only the failed chats and lists the ones off screen before deleting", async () => {
    vi.mocked(listCrmInboxConversations).mockImplementation(async ({ clientStatus }) => ({
      items: clientStatus === "VP" ? [chat("v", "Vera")] : [chat("a", "Anna"), chat("b", "Boris")], nextCursor: null, hasMore: false,
    }));
    vi.mocked(setCrmConversationArchive).mockImplementation(async (id) => {
      if (id === "a") throw new Error("no");
      return { state: "ARCHIVED" };
    });
    mount();
    await screen.findByRole("option", { name: /Anna/ });
    fireEvent.click(screen.getByRole("button", { name: "Изм." }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Anna/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Boris/ }));
    fireEvent.click(screen.getByRole("button", { name: "В архив" }));
    // The choice is frozen while the requests run.
    fireEvent.click(screen.getByRole("checkbox", { name: /Boris/ }));
    expect(screen.getByRole("status")).toHaveTextContent("Выбрано: 2");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Выбрано: 1"));
    fireEvent.click(screen.getByRole("button", { name: "ВП 12" }));
    await screen.findByRole("checkbox", { name: /Vera/ });
    fireEvent.click(screen.getByRole("button", { name: "Удалить (1)" }));
    const hidden = screen.getByRole("list", { name: "Сейчас не видны в списке:" });
    expect(within(hidden).getByText("Anna")).toBeInTheDocument();
    expect(within(hidden).queryByText("Boris")).toBeNull();
  });
});
