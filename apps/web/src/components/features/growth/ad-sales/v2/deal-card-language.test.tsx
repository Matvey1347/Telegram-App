import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale, TelegramAdSaleListItem } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import adSalesRu from "@/i18n/locales/ru/ad-sales/common";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";
import { CrmClientField } from "../../crm/crm-client-field";
import { SalesListV2 } from "./sales-list-v2";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: ({ unassignedLabel }: { unassignedLabel?: string }) => <p>{unassignedLabel}</p>,
}));

const placement = (id: string) => ({
  id, telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", status: "RESERVED",
  agreedPrice: "10", recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "5", currency: "USD",
});
const deal = {
  id: "a", advertiserName: "Анна Петрова", status: "RESERVED", origin: "DIRECT", settlementCurrency: "USD",
  totalAgreedAmount: "20", totalPaidAmount: "5", outstandingAmount: "15", placements: [placement("p"), placement("q")],
  payments: [{ id: "pay", accountId: "usd", amount: "5", currency: "USD", paidAt: "2030-02-01T10:00:00.000Z", status: "RECORDED",
    allocations: [{ telegramAdSalePlacementId: "p", amount: "5", currency: "USD" }] }],
} as unknown as TelegramAdSale;

function wrap(node: React.ReactNode, design: "classic" | "v2") {
  return render(
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": adSalesRu }}>
      <QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider>
    </I18nProvider></AppearanceProvider>,
  );
}
const openCard = (design: "classic" | "v2", sale = deal) => wrap(<SaleDetailsModal
  open sale={sale} onClose={vi.fn()} accounts={[{ id: "usd", name: "Карта", currency: "USD", isActive: true }] as unknown as Account[]}
  channels={[{ id: "c", title: "Канал" }] as unknown as TelegramChannel[]} productsByChannelId={{ c: [] }} settings={undefined} rates={undefined}
  onSave={vi.fn(async () => undefined)} onAction={vi.fn(async () => undefined)} onDeletePayment={vi.fn(async () => undefined)} onCreatePayment={vi.fn(async () => undefined)}
  onChangeCurrency={vi.fn(async () => undefined)} systemBotConnected
/>, design);

/** Everything a person can read in the open windows, currency code, time zone and Telegram aside. */
const words = () => screen.getAllByRole("dialog", { hidden: true }).flatMap((dialog) => [
  dialog.textContent ?? "",
  ...[...dialog.querySelectorAll("[aria-label], [placeholder], [title]")].flatMap((node) =>
    ["aria-label", "placeholder", "title"].map((name) => node.getAttribute(name) ?? "")),
]).flatMap((text) => text.match(/[A-Za-z]{2,}/g) ?? []).filter((word) => !["USD", "UTC", "Telegram"].includes(word));

const latin = words;

describe("deal card language", () => {
  it("shows no English in the Russian v2 card, its payment, client and placement parts", async () => {
    const { unmount } = openCard("v2");
    expect(screen.getByRole("heading", { name: "Сделка" })).toBeInTheDocument();
    expect(screen.getByText("получено")).toBeInTheDocument();
    expect(latin()).toEqual([]);
    const edit = (card: string) => fireEvent.click(screen.getByRole("button", { name: `Изменить: ${card}` }));
    edit("Оплата");
    fireEvent.click(screen.getByRole("button", { name: /^\+.*Карта, 1 февр\. 10:00/ }));
    expect(screen.getByLabelText("Сумма (USD)")).toHaveValue("5");
    expect(latin()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Удалить оплату" }));
    expect(screen.getByRole("heading", { name: "Удалить оплату" })).toBeInTheDocument();
    expect(latin()).toEqual([]);
    fireEvent.click(within(screen.getAllByRole("dialog")[1]).getByRole("button", { name: "Назад" }));
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    edit("Когда");
    fireEvent.click(screen.getByRole("button", { name: "Дата, время или формат для всех" }));
    expect(screen.getByRole("heading", { name: "Для всех размещений" })).toBeInTheDocument();
    expect(latin()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    edit("Клиент");
    expect(screen.getByRole("heading", { name: "Кто купил?" })).toBeInTheDocument();
    // The marketplaces keep their own names.
    expect(latin().filter((word) => !/^(username|adsell|telega|io|ioCollaborator|Collaborator|pro\w*|protelega)$/.test(word))).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить: Пост" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Канал/ })[0]);
    expect(screen.getByRole("heading", { name: "Где пост?" })).toBeInTheDocument();
    for (const name of [/^Уже вышедший пост/, /^Добавить позже/, /^Без поста/, /^Написать здесь/, /^Из бота/]) {
      fireEvent.click(screen.getByRole("radio", { name }));
      // The texts of the editor are loaded when it opens.
      await waitFor(() => expect(latin().filter((word) => !/^(MP|WebM|GIF|https|me|CH)$/.test(word))).toEqual([]));
    }
    expect(screen.getByRole("button", { name: "Получить пост из бота" })).toBeInTheDocument();
    expect(latin()).toEqual([]);
    unmount();
    openCard("v2", { ...deal, totalPaidAmount: "0", outstandingAmount: "20", payments: [] } as unknown as TelegramAdSale);
    fireEvent.click(screen.getByRole("button", { name: "Записать оплату" }));
    expect(screen.getByRole("heading", { name: "Новая оплата" })).toBeInTheDocument();
    expect(latin()).toEqual([]);
  });

  it("shows no English in the Russian classic card either", () => {
    // The handle sample and the letters of a channel without a picture are not texts.
    const latin = () => words().filter((word) => !/^(CH|username)$/.test(word));
    openCard("classic");
    expect(screen.getByRole("heading", { name: "Сделка · Анна Петрова" })).toBeInTheDocument();
    expect(latin()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Изменить оплату" }));
    expect(screen.getByLabelText("Сумма (USD)")).toBeInTheDocument();
    expect(latin()).toEqual([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Изменить размещение: Канал" })[0]);
    expect(latin()).toEqual([]);
  });
});

describe("deals list avatar", () => {
  it("shows the client's initials when there is no photo", () => {
    const list = {
      channels: [], loading: false, error: null, page: 1, pageSize: 20, search: "", settings: undefined, rates: undefined,
      onPageChange: vi.fn(), onPageSizeChange: vi.fn(), onSearchChange: vi.fn(), onOpenSale: vi.fn(), onDeleteSale: vi.fn(),
    };
    const { container } = wrap(<SalesListV2 {...list} sales={[deal as unknown as TelegramAdSaleListItem]} />, "v2");
    expect(within(container).getByText("АП")).toBeInTheDocument();
    expect(screen.queryByText("USER")).toBeNull();
  });

  it("shows the same initials in the client picker, and the old icon in the classic one", () => {
    const picker = <CrmClientField contact="" selectedAdvertiserId="client-1"
      selectedClient={{ id: "client-1", displayName: "Анна Петрова" }} onSearchAdvertisers={vi.fn(async () => [])}
      onContactChange={vi.fn()} onTelegramChange={vi.fn()} onSelect={vi.fn()} />;
    const { unmount } = wrap(picker, "v2");
    expect(screen.getByText("АП")).toBeInTheDocument();
    unmount();
    wrap(picker, "classic");
    expect(screen.queryByText("АП")).toBeNull();
    expect(screen.getByText("USER")).toBeInTheDocument();
  });
});
