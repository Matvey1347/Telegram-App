import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { CrmContactDetail } from "@telegram-system/shared";
import { api } from "@/lib/http/api-client";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { CrmContactActionModal } from "./crm-contact-action-modal";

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
afterEach(() => { api.defaults.adapter = originalAdapter; });
function openContact(value: CrmContactDetail) {
  api.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    const data = url.includes("/telegram-crm/contacts/") ? value
      : url.includes("/auth/me") ? { user: { id: "user-1" }, workspace: { id: "workspace-1", access: { isOwner: true, permissionKeys: [] } } }
      : [];
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<I18nProvider initialLocale="ru"><QueryClientProvider client={client}><ToastProvider>
    <CrmContactActionModal contactId="contact-1" action="info" onClose={() => {}} />
  </ToastProvider></QueryClientProvider></I18nProvider>);
}

it("shows a populated contact in Russian and uses an avatar placeholder", async () => {
  openContact(contact);
  expect(await screen.findByRole("dialog", { name: /Ada Client.*О клиенте/ })).toBeVisible();
  expect(screen.getByLabelText("Имя")).toHaveValue("Ada Client");
  expect(screen.getByLabelText("Телефон")).toHaveValue("+123");
  expect(screen.getByText("Контактные каналы")).toBeVisible();
  const avatar = screen.getByRole("button", { name: "Аватар контакта" });
  expect(avatar).toHaveTextContent("A");
  expect(avatar.firstElementChild).toHaveClass("!bg-transparent");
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
  expect(screen.getByRole("button", { name: "Аватар контакта" })).toHaveTextContent("A");
});
