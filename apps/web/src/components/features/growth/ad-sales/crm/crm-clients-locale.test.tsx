import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { CrmContactListItem } from "@telegram-system/shared";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountApi, authApi, workspaceMembersApi } from "@/lib/api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import adSalesRu from "@/i18n/locales/ru/ad-sales/common";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmContactCard } from "./crm-contact-card";
import { CrmWorkspace } from "./crm-workspace";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/new/ad-sales",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/v2/section-tabs", () => ({
  useIsV2: () => true,
  InboxBarSpace: () => null,
  SectionTabs: ({ label }: { label: string }) => <nav aria-label={label} />,
}));
vi.mock("@/components/features/operations/ai/crm-ai-usage", () => ({ CrmAiUsage: () => null }));
vi.mock("@/lib/features/growth/use-crm-inbox-realtime", () => ({ useCrmInboxRealtime: () => undefined }));
vi.mock("./crm-ad-sale-launcher", () => ({ CrmAdSaleLauncher: () => null }));

const member = { id: "member-1", name: "Анна", email: null, avatarPresentation: { type: "unicode", value: "🌿" } };
const contact = {
  id: "contact-1", workspaceId: "workspace-1", displayName: "Иван", telegramUsername: null,
  tags: ["Один", "Два", "Три"].map((name) => ({ id: name, name, color: null, assignmentMode: "MANUAL" })),
  ownerMember: member, ownerMemberId: member.id, peer: { photoUrl: "https://example.com/client.jpg" }, isUnassignedClient: false,
  contactChannels: [{ id: "site", type: "OTHER", label: "Сайт", value: "https://example.com", isPrimary: true }], replySummary: { hasTelegramConversation: true },
  salesSummary: {
    totalSalesCount: 1, revenueByCurrency: [], dealMembers: [member], lastDealReturnType: "UNSPECIFIED",
    purchasedChannels: [{ id: "channel-1", title: "Канал", photoUrl: "https://example.com/channel.jpg" }],
  },
} as unknown as CrmContactListItem;

/** Everything a person reads or hears on the screen. */
function screenTexts() {
  const texts: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? "");
  for (const element of document.body.querySelectorAll("*"))
    for (const name of ["aria-label", "title", "placeholder", "alt"]) texts.push(element.getAttribute(name) ?? "");
  return texts.map((text) => text.trim()).filter(Boolean);
}
/** "USER" and "CH" are drawn under every photo by the shared avatar, not by this screen. */
const englishTexts = () => screenTexts().filter((text) => !["USER", "CH"].includes(text) && /[A-Za-z]{2,}/.test(text.replace(/\b(CRM|Telegram|VIP)\b/g, "")));

function renderIn(locale: "ru" | "en", ui: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <I18nProvider initialLocale={locale} preloadedCatalogs={locale === "ru" ? { "ad-sales/common": adSalesRu } : undefined}>{ui}</I18nProvider>
  </QueryClientProvider>);
}

describe("Clients screen language", () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });
  beforeEach(() => {
    vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { id: "workspace-1", primaryCurrency: "UAH", access: { role: "OWNER", isOwner: true, permissions: [] } } } as never);
    vi.spyOn(accountApi, "shell").mockResolvedValue({ workspaceMemberId: member.id } as never);
    vi.spyOn(workspaceMembersApi, "select").mockResolvedValue([]);
    vi.spyOn(telegramCrmApi, "getUnread").mockResolvedValue({} as never);
    vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([]);
    vi.spyOn(telegramCrmApi, "listContacts").mockResolvedValue({
      items: [], availableTags: [{ id: "tag-1", name: "Важный", color: null, assignmentMode: "MANUAL", contactCount: 2 }], counts: { tagged: 0, untagged: 0 }, pagination: { totalPages: 1 },
    } as never);
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("shows the empty list and its filters in Russian", async () => {
    renderIn("ru", <CrmWorkspace surface={{ kind: "contacts" }} />);
    expect(await screen.findByText("Нет подходящих клиентов.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Продать рекламу" })).toBeInTheDocument();
    expect(screen.getByText("Клиентов: 0")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Поиск и фильтры" }));
    expect(screen.getByRole("button", { name: "Экспорт клиентов" })).toBeInTheDocument();
    expect(englishTexts()).toEqual([]);
  });

  it("keeps the English texts for the English interface", async () => {
    renderIn("en", <CrmWorkspace surface={{ kind: "contacts" }} />);
    expect(await screen.findByText("No contacts match this view.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sell ad" })).toBeInTheDocument();
    expect(screen.getByText("0 clients")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
    expect(screen.getByRole("button", { name: "Export clients" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search contacts")).toBeInTheDocument();
  });

  it.each([
    ["ru", "Поиск и фильтры", "Фильтр по тегам", ["Редактировать тег Важный", "Удалить тег Важный"], "Добавить тег"],
    ["en", "Search and filters", "Filter by tags", ["Edit tag Важный", "Delete tag Важный"], "Add tag"],
  ] as const)("opens the tag filter in the interface language (%s)", async (locale, filters, tags, actions, add) => {
    renderIn(locale, <CrmWorkspace surface={{ kind: "contacts" }} />);
    await waitFor(() => expect(telegramCrmApi.listContacts).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: filters }));
    fireEvent.click(screen.getByText(tags));
    for (const name of actions) expect(await screen.findByRole("button", { name })).toBeInTheDocument();
    expect(screen.getByText(add)).toBeInTheDocument();
    if (locale === "ru") expect(englishTexts()).toEqual([]);
  });

  it.each([
    ["ru", "Действия: Иван", "Назначить теги", "Теги клиента", "О клиенте", "Переместить в статус", "Отказался покупать", "Основной контакт: другой канал связи"],
    ["en", "Actions for Иван", "Assign tags", "Client tags", "About the client", "Move to status", "Declined to buy", "Active contact: Other"],
  ] as const)("opens the client menu in the interface language (%s)", async (locale, actions, assign, editor, info, move, status, channel) => {
    renderIn(locale, <CrmContactCard contact={contact} canEdit canViewSales onMoveStatus={vi.fn()} onAction={vi.fn()} />);
    expect(screen.getByTitle(channel)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: actions }));
    expect(screen.getByRole("menuitem", { name: info })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: assign }));
    expect(await screen.findByText(editor)).toBeInTheDocument();
    if (locale === "ru") expect(englishTexts()).toEqual([]);
    fireEvent.click(screen.getByRole("menuitem", { name: move }));
    expect(await screen.findByRole("menuitem", { name: status })).toBeInTheDocument();
    if (locale === "ru") expect(englishTexts()).toEqual([]);
    else expect(screen.getByRole("menu", { name: move }).textContent).not.toMatch(/[А-Яа-я]/);
  });

  it("names every part of a client card in Russian and leaves user data alone", () => {
    renderIn("ru", <>
      <CrmContactCard contact={contact} canViewSales onAction={vi.fn()} />
      <CrmContactCard contact={{ ...contact, isUnassignedClient: true }} canViewSales onAction={vi.fn()} />
    </>);
    expect(screen.getByRole("button", { name: "Действия: Иван" })).toBeInTheDocument();
    expect(screen.getByText("Клиент не указан")).toBeInTheDocument();
    expect(englishTexts()).toEqual([]);
  });
});
