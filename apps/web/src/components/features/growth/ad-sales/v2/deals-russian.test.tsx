import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale, TelegramAdSaleListItem } from "@telegram-system/shared";
import { ToastProvider } from "@/providers/toast-provider";
import { DealPlacements } from "../deal-placements";
import { DealsHeader } from "./deals-header";
import { SalesListV2 } from "./sales-list-v2";

vi.mock("@/providers/i18n-provider", () => {
  const i18n = { locale: "ru", t: (key: string) => key };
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
  onPageChange: vi.fn(), onPageSizeChange: vi.fn(), onSearchChange: vi.fn(), onOpenSale: vi.fn(), onDeleteSale: vi.fn(),
};

describe("v2 deals in Russian", () => {
  it("names the page and has one main button: the list's own", () => {
    const { rerender } = render(<DealsHeader />);
    expect(screen.getByRole("heading", { level: 1, name: "Сделки" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    const onCreate = vi.fn();
    rerender(<DealsHeader onCreate={onCreate} />);
    fireEvent.click(screen.getByRole("button", { name: "Продал рекламу" }));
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

  it("translates a placement only for the v2 card", () => {
    const props = { sale: sale as unknown as TelegramAdSale, drafts: [], channels: new Map(), productsByChannelId: {}, onPlacement: vi.fn() };
    const { rerender } = render(<DealPlacements {...props} ru />);
    expect(screen.getByRole("button", { name: /^Изменить размещение/ })).toBeInTheDocument();
    rerender(<DealPlacements {...props} />);
    expect(screen.getByRole("button", { name: /^Edit placement/ })).toBeInTheDocument();
  });
});
