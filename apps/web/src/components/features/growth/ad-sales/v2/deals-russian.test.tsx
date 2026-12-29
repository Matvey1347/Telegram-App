import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { ToastProvider } from "@/providers/toast-provider";
import { DealsHeader } from "./deals-header";
import { SalesListV2 } from "./sales-list-v2";

vi.mock("@/providers/i18n-provider", () => {
  const i18n = { locale: "ru", t: (key: string) => ({ "dealCard.noSum": "сумма не указана", "dealCard.estimate": "Ориентир" } as Record<string, string>)[key] ?? key };
  return { useI18n: () => i18n, useOptionalI18n: () => i18n };
});

const sale = {
  id: "a", advertiserName: "Ann", status: "DRAFT", origin: null, settlementCurrency: "USD",
  totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10",
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2030-03-02T10:00:00.000Z", timezone: "UTC", status: "DRAFT", agreedPrice: "10", currency: "USD" }],
} as unknown as TelegramAdSaleListItem;
const wrap = (node: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider>,
);
const list = {
  channels: [], loading: false, error: null, page: 1, pageSize: 20, search: "", settings: undefined, rates: undefined,
  onPageChange: vi.fn(), onPageSizeChange: vi.fn(), onSearchChange: vi.fn(), onOpenSale: vi.fn(), onDeleteSale: vi.fn(), saleAccess: () => ({ edit: true, pay: true, remove: true }),
};

describe("v2 deals in Russian", () => {
  it("says the amount is not specified for unpaid leads without a count", () => {
    wrap(<SalesListV2 {...list} sales={[{ ...sale, dealKind: "LEADS", leadCount: null,
      totalAgreedAmount: "0", outstandingAmount: "0" }]} />);
    expect(screen.getByText("сумма не указана")).toBeInTheDocument();
  });

  it("shows a planned amount when a deferred deal has both price and count", () => {
    wrap(<SalesListV2 {...list} sales={[{ ...sale, dealKind: "LEADS", leadUnitPrice: "5", leadCount: 10,
      totalAgreedAmount: "0", outstandingAmount: "0" }]} />);
    expect(screen.getByText(/ориентир/i)).toHaveTextContent("50");
  });

  it("names the page and has one main button: in the row of the title, not in the list", () => {
    const onCreate = vi.fn();
    wrap(<><DealsHeader onCreate={onCreate} /><SalesListV2 {...list} onCreateSale={onCreate} sales={[sale]} /></>);
    const heading = screen.getByRole("heading", { level: 1, name: "Сделки" });
    const button = screen.getByRole("button", { name: "Продал рекламу" });
    expect(button.parentElement).toBe(heading.parentElement);
    // A column would drop the button under the title on a phone.
    expect(button.parentElement).toHaveClass("flex", "flex-wrap");
    expect(button.parentElement).not.toHaveClass("flex-col");
    expect(button).toHaveClass("nx-add");
    fireEvent.click(button);
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("speaks Russian in the list and in the row menu", () => {
    wrap(<SalesListV2 {...list} sales={[sale]} />);
    expect(screen.getByPlaceholderText("Поиск по имени клиента")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Действия: Ann" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Изменить сделку", "Отправить подтверждение в бот", "Удалить сделку",
    ]);
  });

  it("says in Russian that there are no deals or that they did not load", () => {
    wrap(<><SalesListV2 {...list} sales={[]} /><SalesListV2 {...list} sales={[]} error={new Error("offline")} /></>);
    expect(screen.getByText("Сделок нет.")).toBeInTheDocument();
    expect(screen.getByText("Не удалось загрузить сделки.")).toBeInTheDocument();
  });
});
