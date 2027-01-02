import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CrmContactDetail, CrmConversationListItem, CrmInboxConversationItem } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatDetailsPanel } from "@/components/chat/chat-details-panel";
import { telegramAdSalesApi } from "@/lib/api";
import * as inboxApi from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmInboxDetailsV2 } from "./crm-inbox-details-v2";

vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("../crm-inbox-purchases", () => ({ CrmInboxPurchases: () => <p>Purchases</p> }));
vi.mock("../crm-client-links", () => ({ CrmClientLinks: ({ advertiserId, canEdit, onBusyChange }: { advertiserId: string; canEdit: boolean; onBusyChange?: (busy: boolean) => void }) => <><p>Links of {advertiserId} {String(canEdit)}</p><button onClick={() => onBusyChange?.(true)}>Start regional add</button></> }));

const tag = (id: string, name: string) => ({ id, name, color: null, assignmentMode: "MANUAL", isSystem: false, systemKey: null, emojiPresentation: null });
const contact = { id: "client-a", workspaceId: "w", displayName: "Анна", ownerMemberId: "me", manualSalesStatus: "VP", salesStatusChangedAt: null,
  lastInboundAt: null, lastOutboundAt: null, tags: [tag("t1", "Постоянный")], counts: { deals: 2 } } as unknown as CrmContactDetail;
const conversation = { id: "chat", workspaceId: "w", contactId: "client-a", telegramCrmPeerId: "p", state: "ACTIVE", peer: { id: "p", username: "anna_test", firstName: "Анна" } } as CrmConversationListItem;

const leadsContact = { ...contact, manualSalesStatus: "LEADS" } as CrmContactDetail;

function mount({ chat = conversation, item, locale = "ru" as "ru" | "en", canManage = true, canEditOwn = false, currentMemberId = "me" }: {
  chat?: CrmConversationListItem; item?: CrmInboxConversationItem; locale?: "ru" | "en"; canManage?: boolean; canEditOwn?: boolean; currentMemberId?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<I18nProvider initialLocale={locale}><QueryClientProvider client={client}>
    <CrmInboxDetailsV2 conversation={chat} item={item} canManage={canManage} canEditOwn={canEditOwn} currentMemberId={currentMemberId} canViewSales />
  </QueryClientProvider></I18nProvider>);
}
const row = (name: string) => screen.findByRole("region", { name });

beforeEach(() => {
  vi.restoreAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.spyOn(telegramCrmApi, "getContact").mockResolvedValue(contact);
  vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([tag("t1", "Постоянный"), tag("t2", "Новый")] as never);
  vi.spyOn(inboxApi, "getCrmInboxFacets").mockResolvedValue({ statuses: { LEADS: 1 } } as never);
  vi.spyOn(telegramAdSalesApi, "getClientLeadPrice").mockResolvedValue({ leadUnitPrice: "12", leadCurrency: "UAH" });
  vi.spyOn(telegramAdSalesApi, "listAdvertiserChannels").mockResolvedValue([{ id: "c1", advertiserId: "client-a", title: "Канал клиента", photoUrl: null }] as never);
  vi.spyOn(telegramAdSalesApi, "listRegionalGrids").mockResolvedValue([]);
  vi.spyOn(telegramAdSalesApi, "listAdvertiserChannelPages").mockResolvedValue([]);
});

describe("chat side panel in the new design", () => {
  it("keeps the channel window open while regional links are being added", async () => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue(leadsContact);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Изменить: Каналы" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start regional add" }));
    expect(screen.getByRole("button", { name: "Закрыть диалог" })).toBeDisabled();
  });
  it("shows the status, only the assigned tags and the client's channels", async () => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue(leadsContact);
    mount();
    expect(await within(await row("Статус")).findByText("Заливы")).toBeInTheDocument();
    expect(await row("Теги")).toHaveTextContent("Постоянный");
    expect(screen.queryByText("Новый")).toBeNull();
    expect(await within(await row("Каналы")).findByText("Канал клиента")).toBeInTheDocument();
    expect(telegramAdSalesApi.listAdvertiserChannels).toHaveBeenCalledWith("client-a", false);
    expect(screen.getByText("Purchases")).toBeInTheDocument();
  });

  describe("with a regional grid", () => {
    const channel = (id: string, title: string, photoUrl: string | null = null) => ({ id, advertiserId: "client-a", title, photoUrl });
    const entry = (channelId: string, isPrimary = false) => ({ id: `e-${channelId}`, channelId, region: channelId, isPrimary, verificationStatus: "match",
      channel: { title: channelId, archivedAt: null }, link: { url: `t.me/${channelId}`, archivedAt: null } });
    const cities = [channel("sumy", "Суми | Репортер"), channel("kyiv", "Київ | Репортер"), channel("lviv", "Львів | Репортер")];
    const lines = async () => within(await row("Каналы")).findAllByRole("listitem");
    beforeEach(() => {
      vi.mocked(telegramCrmApi.getContact).mockResolvedValue(leadsContact);
      vi.mocked(telegramAdSalesApi.listAdvertiserChannels).mockResolvedValue(cities as never);
      vi.mocked(telegramAdSalesApi.listRegionalGrids).mockResolvedValue([{ id: "grid", entries: [entry("sumy"), entry("kyiv", true), entry("lviv")] }]);
    });

    it("is one line with the main channel's picture, read from Telegram when it was not saved", async () => {
      vi.mocked(telegramAdSalesApi.listAdvertiserChannelPages).mockResolvedValue([{ channelId: "kyiv", photoUrl: "data:image/webp;base64,S1lJVg==", subscribers: 5 }]);
      mount();
      expect((await lines()).map((line) => line.textContent)).toEqual([expect.stringContaining("Сетка Репортер")]);
      const line = (await lines())[0];
      await waitFor(() => expect(line.querySelector("img")).toHaveAttribute("src", "data:image/webp;base64,S1lJVg=="));
      expect(vi.mocked(telegramAdSalesApi.listAdvertiserChannelPages).mock.calls).toEqual([["client-a", "kyiv"]]);
      expect(screen.queryByText(/Суми|Львів/)).toBeNull();
    });

    it("asks for the picture again when the card is reopened after Telegram showed none", async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const open = () => render(<I18nProvider initialLocale="ru"><QueryClientProvider client={client}>
        <CrmInboxDetailsV2 conversation={conversation} canManage canEditOwn={false} canViewSales={false} /></QueryClientProvider></I18nProvider>);
      const pages = vi.mocked(telegramAdSalesApi.listAdvertiserChannelPages);
      const picture = async () => (await lines())[0].querySelector("img");
      const first = open();
      await waitFor(() => expect(client.getQueryData(["telegram-advertiser-channels", "client-a", "pages", "kyiv"])).toEqual([]));
      first.unmount();
      pages.mockResolvedValue([{ channelId: "kyiv", photoUrl: "data:image/webp;base64,S1lJVg==", subscribers: 5 }]);
      const second = open();
      await waitFor(async () => expect(await picture()).not.toBeNull());
      second.unmount();
      open();
      expect(await picture()).not.toBeNull();
      expect(pages).toHaveBeenCalledTimes(2);
    });

    it("uses the saved picture without asking Telegram and keeps channels outside the grid as they were", async () => {
      vi.mocked(telegramAdSalesApi.listAdvertiserChannels).mockResolvedValue([channel("own", "Отдельный"), cities[0], { ...cities[1], photoUrl: "https://cdn.test/kyiv.jpg" }, cities[2]] as never);
      mount();
      await within(await row("Каналы")).findByText("Сетка Репортер");
      const [grid, own, ...rest] = await lines();
      expect(grid.querySelector("img")).toHaveAttribute("src", "https://cdn.test/kyiv.jpg");
      expect(own).toHaveTextContent("Отдельный");
      expect(rest).toEqual([]);
      expect(telegramAdSalesApi.listAdvertiserChannelPages).not.toHaveBeenCalled();
    });

    it("has a line for every grid and none for a grid without live channels", async () => {
      vi.mocked(telegramAdSalesApi.listRegionalGrids).mockResolvedValue([
        { id: "a", entries: [entry("sumy", true), entry("archived")] }, { id: "b", entries: [entry("kyiv", true), entry("lviv")] },
        { id: "gone", entries: [entry("archived")] }, { id: "empty", entries: [] }]);
      mount();
      expect((await lines()).map((line) => line.textContent)).toEqual([expect.stringContaining("Сетка Суми | Репортер"), expect.stringContaining("Сетка Репортер")]);
    });

    it("lists the channels when the grids did not load", async () => {
      vi.mocked(telegramAdSalesApi.listRegionalGrids).mockRejectedValue({ response: { status: 404 } });
      mount();
      await within(await row("Каналы")).findByText("Суми | Репортер");
      expect(await lines()).toHaveLength(3);
    });
  });

  it("moves the client to a chosen status and shows it even when the chat is not in the open list", async () => {
    const setStatus = vi.spyOn(crmSalesWorkflowApi, "setStatus").mockResolvedValue({ conversationId: "chat", contactId: "client-a", manualStatus: "LEADS", nextContactAt: null } as never);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Изменить: Статус" }));
    fireEvent.click(await screen.findByRole("button", { name: "Заливы" }));
    await waitFor(() => expect(setStatus).toHaveBeenCalledWith("chat", { manualStatus: "LEADS" }));
    expect(screen.queryByRole("button", { name: "Заливы" })).toBeNull();
    await waitFor(async () => expect(await row("Статус")).toHaveTextContent("Заливы"));
    expect(telegramCrmApi.getContact).toHaveBeenCalledTimes(1);
  });

  const leadRows = () => ["Цена за заявку", "Каналы"].map((name) => screen.queryByRole("region", { name }) !== null);

  it("has no price per lead and no channels for a client outside «Заливы»", async () => {
    mount();
    expect(await row("Теги")).toBeInTheDocument();
    expect(leadRows()).toEqual([false, false]);
    expect(telegramAdSalesApi.getClientLeadPrice).not.toHaveBeenCalled();
    expect(telegramAdSalesApi.listAdvertiserChannels).not.toHaveBeenCalled();
  });

  it("shows the saved price and channels as soon as «Заливы» is chosen and hides them on the way back", async () => {
    let answer = () => {};
    vi.spyOn(crmSalesWorkflowApi, "setStatus").mockImplementation((_id, { manualStatus }) => new Promise((resolve) => {
      answer = () => resolve({ conversationId: "chat", contactId: "client-a", manualStatus, nextContactAt: null } as never);
    }));
    const savePrice = vi.spyOn(telegramAdSalesApi, "setClientLeadPrice");
    mount();
    const choose = async (name: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Изменить: Статус" }));
      fireEvent.click(await screen.findByRole("button", { name }));
    };
    await choose("Заливы");
    // Both directions are checked before the server answers.
    expect(await row("Цена за заявку")).toHaveTextContent("12");
    expect(await within(await row("Каналы")).findByText("Канал клиента")).toBeInTheDocument();
    answer();
    await choose("ВП");
    await waitFor(() => expect(leadRows()).toEqual([false, false]));
    answer();
    await choose("Заливы");
    expect(await row("Цена за заявку")).toHaveTextContent("12");
    expect(savePrice).not.toHaveBeenCalled();
  });

  it("follows the live status of the open list", async () => {
    mount({ item: { id: "chat", state: "ACTIVE", clientStatus: "LEADS" } as CrmInboxConversationItem });
    expect(await row("Каналы")).toBeInTheDocument();
  });

  it("goes back to the old status and says so when the server refuses", async () => {
    vi.spyOn(crmSalesWorkflowApi, "setStatus").mockRejectedValue(new Error("no"));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Изменить: Статус" }));
    fireEvent.click(await screen.findByRole("button", { name: "В работе" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось изменить статус.");
    expect(await row("Статус")).toHaveTextContent("ВП");
  });

  it("takes the live status from the open list", async () => {
    mount({ item: { id: "chat", state: "ACTIVE", clientStatus: "SCHEDULED" } as CrmInboxConversationItem });
    expect(await row("Статус")).toHaveTextContent("Запланированные");
  });

  it.each([
    ["only ordinary conversations", false, "Без статуса"],
    ["messages waiting in Telegram's schedule", true, "Запланированные"],
  ])("without the chat in the open list, reads the status of a client with %s", async (_name, hasScheduledTelegramMessages, status) => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue({ ...contact, manualSalesStatus: null, hasScheduledTelegramMessages, counts: { conversations: 2 } } as CrmContactDetail);
    mount();
    expect(await row("Статус")).toHaveTextContent(status);
  });

  it("opens every tag only on Change and shows an added one in the row", async () => {
    const save = vi.spyOn(telegramCrmApi, "setContactTags").mockResolvedValue([tag("t1", "Постоянный"), tag("t2", "Новый")] as never);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Изменить: Теги" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Новый" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("client-a", ["t1", "t2"], false));
    fireEvent.click(screen.getByRole("button", { name: "Готово: Теги" }));
    await waitFor(async () => expect(await row("Теги")).toHaveTextContent("Новый"));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("opens the ready list of channels and links in a window", async () => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue(leadsContact);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Изменить: Каналы" }));
    expect(await screen.findByText("Links of client-a true")).toBeInTheDocument();
  });

  it("says when nothing is set, and offers a retry when channels did not load", async () => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue({ ...leadsContact, tags: [] });
    vi.mocked(telegramAdSalesApi.listAdvertiserChannels).mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    mount();
    expect(await row("Теги")).toHaveTextContent("Не назначены");
    fireEvent.click(await screen.findByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Не добавлены")).toBeInTheDocument();
  });

  it.each([
    ["no right to edit", { canManage: false }, 0],
    ["own clients only, someone else's client", { canManage: false, canEditOwn: true, currentMemberId: "other" }, 0],
    ["own clients only, own client", { canManage: false, canEditOwn: true }, 4],
  ])("%s", async (_name, rights, buttons) => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue(leadsContact);
    mount(rights);
    expect(await within(await row("Статус")).findByText("Заливы")).toBeInTheDocument();
    expect(await screen.findByText("Канал клиента")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^Изменить/ })).toHaveLength(buttons);
  });

  const withoutCard = { ...conversation, contactId: null };

  it("makes the card of a chat that has none by itself, once, and lets the status change", async () => {
    const promote = vi.spyOn(telegramCrmApi, "promoteInboxPeer").mockResolvedValue({ peerId: "p", linkedConversationCount: 1, contact: { id: "client-a", displayName: "Анна" } } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (current: CrmConversationListItem) => <I18nProvider initialLocale="ru"><QueryClientProvider client={client}>
      <CrmInboxDetailsV2 conversation={current} canManage canEditOwn={false} canViewSales={false} /></QueryClientProvider></I18nProvider>;
    const view = render(tree(withoutCard));
    expect(screen.queryByRole("button", { name: "Создать клиента" })).toBeNull();
    await waitFor(() => expect(client.getQueryData(telegramCrmKeys.conversationDetail("chat"))).toMatchObject({ contactId: "client-a" }));
    view.rerender(tree({ ...withoutCard }));
    view.rerender(tree(conversation));
    expect(await screen.findByRole("button", { name: "Изменить: Статус" })).toBeInTheDocument();
    expect(promote).toHaveBeenCalledOnce();
    expect(promote).toHaveBeenCalledWith("p", "NEW");
  });

  it("offers a retry when the card was not made", async () => {
    const promote = vi.spyOn(telegramCrmApi, "promoteInboxPeer").mockRejectedValue(new Error("no"));
    mount({ chat: withoutCard });
    fireEvent.click(await screen.findByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(promote).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["a bot", { chat: { ...withoutCard, peer: { ...conversation.peer, isBot: true } } }, "Это бот, карточка клиента для него не нужна."],
    ["no right to edit clients", { chat: withoutCard, canManage: false, canEditOwn: true }, "Карточка клиента появится после следующей синхронизации."],
  ])("makes no card for %s and says why", (_name, props, text) => {
    const promote = vi.spyOn(telegramCrmApi, "promoteInboxPeer");
    mount(props);
    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(screen.queryByRole("button")).toBeNull();
    expect(promote).not.toHaveBeenCalled();
  });

  it("speaks English in an English interface", async () => {
    mount({ locale: "en" });
    expect(await screen.findByRole("button", { name: "Change: Status" })).toBeInTheDocument();
  });
});

it("has no header line, only a cross over the corner", () => {
  const onClose = vi.fn();
  const { container } = render(<ChatDetailsPanel hideTitle floatingClose closeLabel="Закрыть панель" title="Анна" onClose={onClose}><p>Body</p></ChatDetailsPanel>);
  expect(container.querySelector("header")!.className).toMatch(/floatingHeader/);
  expect(screen.getByRole("complementary", { name: "Анна" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Закрыть панель" }));
  expect(onClose).toHaveBeenCalledOnce();
});
