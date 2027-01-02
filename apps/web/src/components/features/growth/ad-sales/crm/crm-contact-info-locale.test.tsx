import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CrmContactDetail } from "@telegram-system/shared";
import { authKeys } from "@/lib/query-keys";
import { api } from "@/lib/http/api-client";
import adSalesRu from "@/i18n/locales/ru/ad-sales/common";
import adSalesEn from "@/i18n/locales/en/ad-sales/common";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { CrmContactActionModal } from "./crm-contact-action-modal";

const design = vi.hoisted(() => ({ v2: false }));
vi.mock("@/components/layout/v2/section-tabs", async (original) => ({
  ...(await original<typeof import("@/components/layout/v2/section-tabs")>()),
  useIsV2: () => design.v2,
}));
vi.mock("@/providers/appearance-provider", async (original) => ({
  ...(await original<typeof import("@/providers/appearance-provider")>()),
  useAppearance: () => ({ appearance: { design: design.v2 ? "v2" : "classic" } }),
}));

const contact: CrmContactDetail = {
  id: "contact-1",
  workspaceId: "workspace-1",
  displayName: "Ada Client",
  companyName: "Analytical Engines",
  telegramUsername: "ada",
  phone: "+123",
  email: "ada@example.com",
  website: null,
  description: "Returning customer",
  source: "Telegram",
  stage: "CUSTOMER",
  ownerMemberId: "member-1",
  lastContactAt: null,
  lastInboundAt: null,
  lastOutboundAt: null,
  lastPurchaseAt: null,
  nextContactAt: null,
  archivedAt: null,
  activeDealCount: 0,
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:00:00.000Z",
  ownerMember: {
    id: "member-1",
    name: "Owner",
    email: null,
    avatarPresentation: null,
  },
  peers: [
    {
      id: "peer-1",
      telegramUserId: "42",
      username: "ada",
      firstName: "Ada",
      lastName: null,
      photoUrl: null,
    },
  ],
  contactChannels: [],
  conversationAccounts: [
    {
      id: "account-1",
      label: "Telegram manager",
      username: "tgManage770",
      photoUrl: "https://cdn.example/manager.jpg",
    },
  ],
  unreadCount: 0,
  tags: [],
  paymentSummary: [],
  counts: { conversations: 0, deals: 0, openTasks: 0, activities: 0 },
};


const originalAdapter = api.defaults.adapter;
afterEach(() => { api.defaults.adapter = originalAdapter; design.v2 = false; });
type Options = { fails?: (method: string, url: string) => boolean; permissionKeys?: string[]; onPatch?: (body: unknown) => void };
function openContact(value: CrmContactDetail, preparations: unknown[] = [], options: Options | "ru" | "en" = {}) {
  const locale = typeof options === "string" ? options : "ru";
  const { fails, permissionKeys, onPatch } = typeof options === "string" ? {} : options;
  const session = { user: { id: "user-1" }, workspace: { id: "workspace-1", access: { isOwner: !permissionKeys, permissionKeys: permissionKeys ?? [] } } };
  api.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    if (fails?.(config.method ?? "get", url)) throw new Error("offline");
    if (config.method === "patch") onPatch?.(JSON.parse(config.data));
    const data = url.includes("/icons") ? [{ id: "new-icon", type: "image", name: "New photo", imageUrl: "https://cdn.example/new.jpg" }]
      : url.includes("/lead-discovery/contacts/") ? { items: preparations, hasMore: false }
      : url.includes("/telegram-crm/contacts/") ? value
      : url.includes("/auth/me") ? session
      : [];
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(authKeys.me(), session);
  render(<I18nProvider initialLocale={locale} preloadedCatalogs={{ "ad-sales/common": locale === "ru" ? adSalesRu : adSalesEn }}><QueryClientProvider client={client}><ToastProvider>
    <CrmContactActionModal contactId="contact-1" action="info" onClose={() => {}} />
  </ToastProvider></QueryClientProvider></I18nProvider>);
}

it("shows the owner label in the v2 contact form", async () => {
  design.v2 = true;
  openContact(contact);
  expect(await screen.findByText("Ответственный")).toBeVisible();
  expect(screen.getByRole("button", { name: "Ответственный" })).toBeVisible();
});

it.each([
  ["LEADS", true, true],
  ["VP", true, false],
  [null, true, false],
  ["LEADS", false, false],
] as const)("status %s, new design %s: channels and price per lead shown: %s", async (manualSalesStatus, v2, shown) => {
  design.v2 = v2;
  const saved: unknown[] = [];
  openContact({ ...contact, manualSalesStatus }, [], { onPatch: (body) => saved.push(body) });
  const name = await screen.findByLabelText("Имя");
  if (shown) expect(await screen.findByRole("group", { name: "Каналы клиента" })).toBeVisible();
  else expect(screen.queryByRole("group", { name: "Каналы клиента" })).toBeNull();
  fireEvent.submit(name.closest("form")!);
  await waitFor(() => expect(saved).toHaveLength(1));
  // Saving the card never mentions the hidden values, so the API keeps them.
  expect(Object.keys(saved[0] as object).filter((key) => /lead|channel|price/i.test(key))).toEqual([]);
});

it("shows a populated contact in Russian and uses an avatar placeholder", async () => {
  openContact(contact);
  expect(await screen.findByRole("dialog", { name: /Ada Client.*О клиенте/ })).toBeVisible();
  expect(screen.getByLabelText("Имя")).toHaveValue("Ada Client");
  expect(screen.getByLabelText("Телефон")).toHaveValue("+123");
  expect(screen.getByText("Способы связи")).toBeVisible();
  const avatar = screen.getByRole("button", { name: "Аватар контакта" });
  expect(avatar.querySelector("svg.lucide-user-round")).toBeTruthy();
  const headerPhoto = screen.getByRole("dialog").querySelector("h3 img");
  expect(headerPhoto?.parentElement?.querySelector("svg.lucide-user-round")).toBeNull();
  fireEvent.error(headerPhoto!);
  expect(screen.getByRole("dialog").querySelectorAll("svg.lucide-user-round")).toHaveLength(2);
  expect(screen.queryByText("USER")).toBeNull();
  expect(screen.getByLabelText("Имя пользователя Telegram")).toHaveValue("ada");
  expect(screen.getByLabelText("Эл. почта")).toHaveValue("ada@example.com");
  expect(screen.getByLabelText("Описание")).toHaveValue("Returning customer");
  expect(screen.getByRole("button", { name: "Сохранить изменения" })).toBeVisible();
  expect(screen.getByPlaceholderText("Ссылка на профиль или имя пользователя")).toBeVisible();
  expect(screen.queryByText("Contact avatar")).toBeNull();
});


it("shows the empty contact form in Russian", async () => {
  openContact({ ...contact, telegramUsername: null, phone: null, email: null, description: null, peers: [] });
  expect(await screen.findByLabelText("Имя")).toHaveValue("Ada Client");
  expect(screen.getByLabelText("Телефон")).toHaveValue("");
  expect(screen.getByRole("button", { name: "Добавить" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Аватар контакта" }).querySelector("svg.lucide-user-round")).toBeTruthy();
});

it("keeps the Telegram username and sync control available in the contact form", async () => {
  openContact({ ...contact, telegramUsername: "zz9864_1226_long_username_123456" });
  const username = await screen.findByLabelText("Имя пользователя Telegram");
  expect(username).toHaveValue("zz9864_1226_long_username_123456");
  const sync = screen.getByRole("button", { name: "Синхронизировать" });
  expect(sync).toBeVisible();
  expect(sync).toHaveTextContent("");
  expect(sync).toHaveAccessibleName("Синхронизировать");
});


it("preserves the contact photo and shows the same fallback when it fails", async () => {
  openContact({ ...contact, avatarIconId: "icon-1", avatarPresentation: { type: "image", id: "icon-1", url: "https://cdn.example/avatar.jpg" } });
  const avatar = await screen.findByRole("button", { name: "Аватар контакта" });
  const photo = avatar.querySelector("img");
  expect(photo).toHaveClass("h-7", "w-7", "rounded-md");
  expect(avatar.querySelector("svg.lucide-user-round")).toBeNull();
  fireEvent.error(photo!);
  expect(avatar.querySelector("svg.lucide-user-round")).toBeTruthy();
});

it("shows a newly selected photo and its fallback if loading fails", async () => {
  openContact(contact);
  const avatar = await screen.findByRole("button", { name: "Аватар контакта" });
  fireEvent.click(avatar);
  fireEvent.click(await screen.findByTitle("New photo"));
  const photo = avatar.querySelector("img");
  expect(photo).toHaveAttribute("src", "https://cdn.example/new.jpg");
  expect(avatar.querySelector("svg.lucide-user-round")).toBeNull();
  fireEvent.error(photo!);
  expect(avatar.querySelector("svg.lucide-user-round")).toBeTruthy();
});

it("shows the empty acquisition sources in Russian", async () => {
  openContact(contact);
  fireEvent.click(await screen.findByRole("button", { name: "Источники AI-поиска и подготовленные предложения" }));
  expect(await screen.findByRole("link", { name: "Добавить проверенный рекламный материал в AI Leads" })).toBeVisible();
});


it("translates the linked candidate risk level", async () => {
  openContact(contact, [{ id: "candidate-1", title: "Candidate", offerType: "AD", sources: [], riskStatus: "NEEDS_REVIEW", preparation: { workflowState: "LINKED", qualification: { score: { riskLevel: "RISK_HIGH" } } } }]);
  fireEvent.click(await screen.findByRole("button", { name: "Источники AI-поиска и подготовленные предложения" }));
  expect(await screen.findByText("Высокий риск")).toBeVisible();
});

it.each([
  ["ru", "Источники AI-поиска и подготовленные предложения", ["Нужна проверка", "Допустимый риск", "Есть риски", "Отклонены"]],
  ["en", "AI-discovered sources and prepared offers", ["Needs review", "Acceptable risk", "Suspicious", "Rejected"]],
] as const)("shows translated candidate risk statuses in sources in %s", async (locale, title, labels) => {
  const codes = ["NEEDS_REVIEW", "ACCEPTABLE", "SUSPICIOUS", "REJECTED"];
  openContact(contact, codes.map((riskStatus, index) => ({ id: `candidate-${index}`, title: `Candidate ${index}`, offerType: "AD", sources: [], riskStatus, preparation: null })), locale);
  fireEvent.click(await screen.findByRole("button", { name: title }));
  for (const label of labels) expect(await screen.findByText(label)).toBeVisible();
  for (const code of codes) expect(screen.queryByText(code)).toBeNull();
});

it("keeps the photo-less avatar from overlapping its caption on narrow screens", async () => {
  openContact(contact);
  const avatar = await screen.findByRole("button", { name: "Аватар контакта" });
  const row = avatar.parentElement!;
  expect(row).toHaveClass("min-w-0", "flex-wrap");
  expect(avatar).toHaveClass("shrink-0");
  expect(screen.getByText("Свой аватар контакта")).toHaveClass("min-w-0", "break-words");
});

it("lets the acquisition sources button take the full width on narrow screens", async () => {
  openContact(contact);
  const button = await screen.findByRole("button", { name: "Источники AI-поиска и подготовленные предложения" });
  expect(button).toHaveClass("w-full", "sm:w-auto");
});

it("explains in Russian that the contact could not be loaded", async () => {
  openContact(contact, [], { fails: (_, url) => url.includes("/telegram-crm/contacts/") });
  expect(await screen.findByText("Не удалось загрузить контакт.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Повторить" })).toBeVisible();
});

it("explains in Russian that the changes could not be saved", async () => {
  openContact(contact, [], { fails: (method) => method === "patch" });
  fireEvent.click(await screen.findByRole("button", { name: "Сохранить изменения" }));
  expect((await screen.findAllByText("Не удалось сохранить изменения контакта."))[0]).toBeVisible();
});

it("names the contact channels and their failure in Russian", async () => {
  openContact({ ...contact, contactChannels: [
    { id: "channel-1", type: "TELEGRAM_USERNAME", value: "ada", label: null, isPrimary: true },
    { id: "channel-2", type: "OTHER", value: "+123", label: null, isPrimary: false },
  ] }, [], { fails: (method) => method !== "get" });
  expect(await screen.findByRole("button", { name: "Активный" })).toBeDisabled();
  expect(screen.getByText("Другое")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Сделать активным" }));
  expect(await screen.findByText(/^Не удалось изменить контакт/)).toBeVisible();
});

it("tells a member without edit rights in Russian that the contact is read-only", async () => {
  openContact(contact, [], { permissionKeys: ["adSales.crm.viewAny"] });
  expect(await screen.findByText("У вас нет прав на изменение контакта.")).toBeVisible();
  expect(screen.getByLabelText("Имя")).toBeDisabled();
});

it("leaves no English in the header avatar and the hints", async () => {
  openContact({ ...contact, telegramUsername: null, peers: [] });
  expect(await screen.findByRole("dialog", { name: /Ada Client.*О клиенте/ })).not.toHaveTextContent("USER");
  expect(screen.getByTitle("Синхронизировать профиль из Telegram")).toBeVisible();
  expect(screen.getByLabelText("Имя пользователя Telegram")).toHaveAttribute("placeholder", "ник");
});

it("names the avatar upload area in Russian", async () => {
  openContact(contact);
  fireEvent.click(await screen.findByRole("button", { name: "Аватар контакта" }));
  fireEvent.click(await screen.findByRole("button", { name: "Загрузить" }));
  expect(await screen.findByRole("region", { name: "Область для вставки и перетаскивания изображения" })).toBeVisible();
});

it("translates an acceptable candidate that has no score yet", async () => {
  openContact(contact, [{ id: "candidate-1", title: "Candidate", offerType: "", sources: [], riskStatus: "ACCEPTABLE", preparation: null }]);
  fireEvent.click(await screen.findByRole("button", { name: "Источники AI-поиска и подготовленные предложения" }));
  expect(await screen.findByText("Допустимый риск")).toBeVisible();
});
