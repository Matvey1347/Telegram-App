import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CrmContactDetail, CrmConversationListItem, CrmInboxConversationItem } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatDetailsPanel } from "@/components/chat/chat-details-panel";
import { telegramAdSalesApi } from "@/lib/api";
import * as inboxApi from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmInboxDetailsV2 } from "./crm-inbox-details-v2";

vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("../crm-inbox-purchases", () => ({ CrmInboxPurchases: () => <p>Purchases</p> }));
vi.mock("../crm-client-links", () => ({ CrmClientLinks: ({ advertiserId, canEdit }: { advertiserId: string; canEdit: boolean }) => <p>Links of {advertiserId} {String(canEdit)}</p> }));

const tag = (id: string, name: string) => ({ id, name, color: null, assignmentMode: "MANUAL", isSystem: false, systemKey: null, emojiPresentation: null });
const contact = { id: "client-a", workspaceId: "w", displayName: "Анна", ownerMemberId: "me", manualSalesStatus: "VP", salesStatusChangedAt: null,
  lastInboundAt: null, lastOutboundAt: null, tags: [tag("t1", "Постоянный")] } as unknown as CrmContactDetail;
const conversation = { id: "chat", workspaceId: "w", contactId: "client-a", telegramCrmPeerId: "p", state: "ACTIVE", peer: { id: "p", username: "anna_test", firstName: "Анна" } } as CrmConversationListItem;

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
  vi.spyOn(telegramAdSalesApi, "listAdvertiserChannels").mockResolvedValue([{ id: "c1", advertiserId: "client-a", title: "Канал клиента", photoUrl: null }] as never);
});

describe("chat side panel in the new design", () => {
  it("shows the status, only the assigned tags and the client's channels", async () => {
    mount();
    expect(await row("Статус")).toHaveTextContent("ВП");
    expect(await row("Теги")).toHaveTextContent("Постоянный");
    expect(screen.queryByText("Новый")).toBeNull();
    expect(await within(await row("Каналы")).findByText("Канал клиента")).toBeInTheDocument();
    expect(telegramAdSalesApi.listAdvertiserChannels).toHaveBeenCalledWith("client-a", false);
    expect(screen.getByText("Purchases")).toBeInTheDocument();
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
    await waitFor(() => expect(save).toHaveBeenCalledWith("client-a", ["t1", "t2"]));
    fireEvent.click(screen.getByRole("button", { name: "Готово: Теги" }));
    await waitFor(async () => expect(await row("Теги")).toHaveTextContent("Новый"));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("opens the ready list of channels and links in a window", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Изменить: Каналы" }));
    expect(await screen.findByText("Links of client-a true")).toBeInTheDocument();
  });

  it("says when nothing is set, and offers a retry when channels did not load", async () => {
    vi.mocked(telegramCrmApi.getContact).mockResolvedValue({ ...contact, tags: [] });
    vi.mocked(telegramAdSalesApi.listAdvertiserChannels).mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    mount();
    expect(await row("Теги")).toHaveTextContent("Не назначены");
    fireEvent.click(await screen.findByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Не добавлены")).toBeInTheDocument();
  });

  it.each([
    ["no right to edit", { canManage: false }, 0],
    ["own clients only, someone else's client", { canManage: false, canEditOwn: true, currentMemberId: "other" }, 0],
    ["own clients only, own client", { canManage: false, canEditOwn: true }, 3],
  ])("%s", async (_name, rights, buttons) => {
    mount(rights);
    expect(await row("Статус")).toHaveTextContent("ВП");
    expect(await screen.findByText("Канал клиента")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^Изменить/ })).toHaveLength(buttons);
  });

  it("offers to create a client in the chosen language when the chat has none", async () => {
    vi.spyOn(telegramCrmApi, "promoteInboxPeer").mockRejectedValue(new Error("no"));
    mount({ chat: { ...conversation, contactId: null } });
    expect(screen.queryByRole("region", { name: "Статус" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Создать клиента" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось создать клиента");
    expect(telegramCrmApi.getContact).not.toHaveBeenCalled();
  });

  it.each([
    ["Изменить: Каналы", () => screen.findByText("Links of client-a true")],
    ["Изменить: Цена за заявку", () => screen.findByRole("textbox", { name: "Цена за заявку" })],
  ])("without a client, «%s» makes one and opens the editor at once", async (button, editor) => {
    vi.spyOn(telegramAdSalesApi, "getClientLeadPrice").mockResolvedValue({ leadUnitPrice: null, leadCurrency: null });
    const promote = vi.spyOn(telegramCrmApi, "promoteInboxPeer").mockResolvedValue({ peerId: "p", linkedConversationCount: 1, contact: { id: "client-a", displayName: "Анна" } } as never);
    const chat = { ...conversation, contactId: null };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (current: CrmConversationListItem) => <I18nProvider initialLocale="ru"><QueryClientProvider client={client}>
      <CrmInboxDetailsV2 conversation={current} canManage canEditOwn={false} canViewSales={false} /></QueryClientProvider></I18nProvider>;
    const view = render(tree(chat));
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(promote).toHaveBeenCalledWith("p", "LEAD"));
    view.rerender(tree(conversation));
    expect(await editor()).toBeInTheDocument();
  });

  it("does not offer channels or a price without a client and the right to create one", () => {
    mount({ chat: { ...conversation, contactId: null }, canManage: false, canEditOwn: true });
    expect(screen.queryByRole("button", { name: /^Изменить/ })).toBeNull();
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
