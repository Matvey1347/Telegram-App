import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramAdSalesApi } from "@/lib/api";

vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track: vi.fn() }) }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));

function open(locale: "ru" | "en", pricing: Partial<TelegramAdSale> = {}) {
  const save = vi.spyOn(telegramAdSalesApi, "saveSaleJob").mockReset().mockResolvedValue({ job: { id: "job", status: "SUCCEEDED", failures: [] }, replayed: false } as never);
  const sale = {
    id: "deal", advertiserId: null, sellerMemberId: null, assignedMemberId: null, status: "CONFIRMED", origin: "DIRECT", advertiserName: "Client",
    totalAgreedAmount: "100", totalPaidAmount: "100", settlementCurrency: "UAH",
    placements: [{ id: "p", status: "RESERVED", telegramChannelId: "channel", currency: "UAH",
      agreedPrice: "100", scheduledAt: "2026-12-01T10:00:00Z", timezone: "UTC" }],
    payments: [{ id: "receipt", accountId: "cash", status: "ACTIVE", amount: "100",
      currency: "UAH", paidAt: "2026-12-01T10:00:00Z", allocations: [] }],
    ...pricing,
  } as TelegramAdSale;
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const close = vi.fn();
  render(<QueryClientProvider client={queryClient}><I18nProvider initialLocale={locale}><ToastProvider>
    <AdSalesSaleDetailsDialog selectedSale={sale} selectedSaleId={sale.id} accounts={[]} channels={[]}
      productsByChannelId={{}} settings={undefined} rates={undefined} queryClient={queryClient}
      setSelectedSaleId={close} setPostEditorPlacement={vi.fn()} setPostTitle={vi.fn()}
      setPostText={vi.fn()} setPostImages={vi.fn()} refreshSaleAfterMutation={vi.fn().mockResolvedValue(undefined)} />
  </ToastProvider></I18nProvider></QueryClientProvider>);
  return { save, close, invalidate };
}

describe("existing deal pricing", () => {
  it("edits an unpaid lead price without inventing a count or amount", async () => {
    const { save, close } = open("en", { dealKind: "LEADS", leadUnitPrice: "6.5", leadCount: null,
      totalAgreedAmount: "0", totalPaidAmount: "0", payments: [],
      placements: [{ id: "p", status: "RESERVED", telegramChannelId: "channel", currency: "UAH", agreedPrice: "0", scheduledAt: "2026-12-01T10:00:00Z", timezone: "UTC" }] as TelegramAdSale["placements"] });
    expect(screen.getByRole("switch", { name: "Paid later" })).toBeChecked();
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "6.57" } });
    fireEvent.click(screen.getByRole("button", { name: /Save changes|^Сохранить/ }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(null));
    expect(save).toHaveBeenCalledWith("deal", { placements: [], payments: [],
      pricing: { dealKind: "LEADS", unitPrice: 6.57, paymentLater: true, expectedAmount: 0 } }, expect.any(String));
  });

  it("does not show zero as the deal amount when the lead count is missing", () => {
    open("en", { dealKind: "LEADS", leadUnitPrice: "6.5", leadCount: null,
      totalAgreedAmount: "0", totalPaidAmount: "0", payments: [] });
    expect(screen.getByText("no price set")).toBeInTheDocument();
  });

  it("shows an estimate for deferred leads with both a price and count", () => {
    open("en", { dealKind: "LEADS", leadUnitPrice: "5", leadCount: 10,
      totalAgreedAmount: "0", totalPaidAmount: "0", payments: [] });
    expect(screen.getByText(/Estimate/)).toHaveTextContent("50");
  });

  it("sends immediate pricing when deferral is turned off with the same values", async () => {
    const { save, close } = open("en", { dealKind: "LEADS", leadUnitPrice: "5", leadCount: 10,
      totalAgreedAmount: "0", totalPaidAmount: "0", payments: [],
      placements: [{ id: "p", status: "RESERVED", telegramChannelId: "channel", currency: "UAH", agreedPrice: "0", scheduledAt: "2026-12-01T10:00:00Z", timezone: "UTC" }] as TelegramAdSale["placements"] });
    fireEvent.click(screen.getByRole("switch", { name: "Paid later" }));
    fireEvent.click(screen.getByRole("button", { name: /Save changes|^Сохранить/ }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(null));
    expect(save).toHaveBeenCalledWith("deal", { placements: [], payments: [],
      pricing: { dealKind: "LEADS", unitPrice: 5, count: 10, expectedAmount: 0 } }, expect.any(String));
  });

  it("calculates lead revenue and sends no separate payment edits", async () => {
    const { save, close, invalidate } = open("ru");
    expect(screen.getByRole("button", { name: "Размещение", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Заявки" }));
    const submit = screen.getByRole("button", { name: /Save changes|^Сохранить/ });
    fireEvent.click(submit);
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Цена за заявку").nextElementSibling).toHaveTextContent("грн");
    fireEvent.change(screen.getByLabelText("Цена за заявку"), { target: { value: "12,50" } });
    fireEvent.change(screen.getByLabelText("Количество заявок"), { target: { value: "6" } });
    expect(screen.getByRole("status")).toHaveTextContent("75грн");
    // 100грн already received, the deal becomes 75: the payment is never rewritten.
    expect(screen.getByTestId("lead-balance")).toHaveTextContent("меньше уже полученного");
    fireEvent.change(screen.getByLabelText("Количество заявок"), { target: { value: "10" } });
    expect(screen.getByTestId("lead-balance")).toHaveTextContent("Получено 100грн, не оплачено 25грн");
    fireEvent.change(screen.getByLabelText("Количество заявок"), { target: { value: "6" } });
    fireEvent.click(submit);
    await waitFor(() => expect(close).toHaveBeenCalledWith(null));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: telegramAdSalesKeys.listRoot() });
    expect(save).toHaveBeenCalledWith("deal",
      { placements: [], payments: [], pricing: { dealKind: "LEADS", unitPrice: 12.5, count: 6, expectedAmount: 100 } }, expect.any(String),
    );
  });

  it("reopens stored pricing in English and can return to placement without touching cash", async () => {
    const { save, close, invalidate } = open("en", { dealKind: "LEADS", leadUnitPrice: "12.5", leadCount: 8 });
    expect(screen.getByLabelText("Price per lead")).toHaveValue("12.5");
    expect(screen.getByLabelText("Lead count")).toHaveValue("8");
    expect(screen.queryByTestId("lead-balance")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Placement" }));
    expect(screen.queryByLabelText("Lead count")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Save changes|^Сохранить/ }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(null));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: telegramAdSalesKeys.listRoot() });
    expect(save).toHaveBeenCalledWith("deal",
      { placements: [], payments: [], pricing: { dealKind: "PLACEMENT", expectedAmount: 100 } }, expect.any(String),
    );
  });

  it("puts the kind switch first, hides return fields and swaps Sale origin for lead fields", () => {
    open("en");
    const kind = screen.getByRole("group", { name: "Deal type" });
    const origin = screen.getByText("Sale origin");
    expect(kind.compareDocumentPosition(origin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText("Тип отдачи")).toBeNull();
    expect(screen.queryByLabelText("Комментарий об отдаче")).toBeNull();
    expect(screen.queryByLabelText("Price per lead")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    expect(screen.queryByText("Sale origin")).toBeNull();
    expect(screen.getByLabelText("Price per lead")).toBeTruthy();
    expect(screen.getByLabelText("Lead count")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Placement" }));
    expect(screen.getByText("Sale origin")).toBeTruthy();
  });

  it("prefills the client's last price per lead when the deal becomes a leads deal and keeps a typed price", async () => {
    const last = vi.spyOn(telegramAdSalesApi, "getAdvertiserLastLeadPrice")
      .mockReset().mockResolvedValue({ unitPrice: "12.5", currency: "UAH" });
    open("en", { advertiserId: "client-1" });
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    await waitFor(() => expect(screen.getByLabelText("Price per lead")).toHaveValue("12.5"));
    expect(last).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledWith("client-1", "UAH");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Placement" }));
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("9");
    expect(last).toHaveBeenCalledTimes(1);
  });

  it("fills the price of a freshly created leads deal that has none yet", async () => {
    vi.spyOn(telegramAdSalesApi, "getAdvertiserLastLeadPrice")
      .mockReset().mockResolvedValue({ unitPrice: "4", currency: "UAH" });
    open("en", { advertiserId: "client-1", dealKind: "LEADS", leadUnitPrice: null, leadCount: null });
    await waitFor(() => expect(screen.getByLabelText("Price per lead")).toHaveValue("4"));
  });

  it("asks nothing for a deal without a client and keeps the price empty", () => {
    const last = vi.spyOn(telegramAdSalesApi, "getAdvertiserLastLeadPrice").mockReset();
    open("en");
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    expect(last).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Price per lead")).toHaveValue("");
  });
});
