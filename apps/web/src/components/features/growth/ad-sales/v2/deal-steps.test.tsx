import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";
import { MoneyStep } from "./deal-steps";
import { NewPaymentView } from "./payment-views";
import { PlacementView } from "./placement-view";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));

const placement = { id: "p", telegramChannelId: "news", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", status: "RESERVED", agreedPrice: "10",
  recommendedPrice: "12", paidAllocatedAmount: "4", currency: "USD", telegramAdProductId: "f", topDurationMinutesSnapshot: 60, feedDurationHoursSnapshot: 24 } as unknown as TelegramAdSale["placements"][number];
const deal = (dealKind: "PLACEMENT" | "LEADS", paid = "4") => ({ id: "a", dealKind, status: "CONFIRMED", settlementCurrency: "USD", totalAgreedAmount: "10", totalPaidAmount: paid,
  outstandingAmount: "6", placements: [placement], payments: paid === "0" ? [] : [{ id: "pay", status: "ACTIVE", amount: paid, allocations: [{ telegramAdSalePlacementId: "p", amount: paid }] }] }) as unknown as TelegramAdSale;
const draft = { id: "p", date: "2030-03-01", time: "10:00", timezone: "UTC", agreedPrice: "10", telegramAdProductId: "f" } as PlacementDraft;
const channels = new Map([["news", { id: "news", title: "News" } as TelegramChannel]]);
const overview = (sale: TelegramAdSale, extra: Partial<DealOverviewProps> = {}) => ({ sale, drafts: [draft], channels, productsByChannelId: {}, payments: [], paymentTimezone: "UTC",
  accounts: [{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[], onPlacement: vi.fn(), onSave: vi.fn(), ...extra }) as unknown as DealOverviewProps;
const show = (node: ReactNode) => render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
  <QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
const placementView = (sale: TelegramAdSale, part: "price" | "post" | "when", extra: object = {}) => <PlacementView part={part} sale={sale} placement={placement} draft={draft} currency="USD"
  channelName="News" channelPhotoUrl={null} products={[]} onChange={vi.fn()} onLoadPosts={async () => []} onSave={async () => undefined} onCancel={async () => undefined} saving={false} error="" {...extra} />;

describe("payment steps", () => {
  it("says that any payment closes a regular deal, and what a leads deal still waits for", () => {
    const { unmount } = show(<NewPaymentView overview={overview(deal("PLACEMENT", "0"))} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "3" } });
    expect(screen.getByText("The deal is then paid in full.")).toBeInTheDocument();
    expect(screen.queryByText(/left/i)).toBeNull();
    unmount();
    show(<NewPaymentView overview={overview(deal("LEADS"))} onSubmit={vi.fn()} />);
    expect(screen.getByText("Deal 10 USD, received 4 USD, left 6 USD")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "1" } });
    expect(screen.getByText("Left after this payment: 5 USD.")).toBeInTheDocument();
  });

  it("asks for the rest of a placement's price only in a leads deal", () => {
    const { unmount } = show(placementView(deal("PLACEMENT"), "price"));
    expect(screen.queryByText("Left to receive")).toBeNull();
    unmount();
    show(placementView(deal("LEADS"), "price"));
    expect(screen.getByText("Left to receive").parentElement).toHaveTextContent("6 USD");
  });

  it("lists typed prices: a cleared one and a free deal are zero", () => {
    const row = () => screen.getByRole("button", { name: /^News/ });
    const { unmount } = show(<MoneyStep overview={overview(deal("PLACEMENT"), { drafts: [{ ...draft, agreedPrice: "" }] })} dirty={false} onView={vi.fn()} />);
    expect(row()).toHaveTextContent("News0 USD");
    unmount();
    show(<MoneyStep overview={overview(deal("PLACEMENT"), { freeDeal: true })} dirty={false} onView={vi.fn()} />);
    expect(row()).toHaveTextContent("News0 USD");
  });
});

describe("placement steps", () => {
  it("keeps the link of a refused save for the next try", async () => {
    const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    show(placementView(deal("PLACEMENT"), "post", { onSave }));
    fireEvent.click(screen.getByRole("radio", { name: /^Paste link/ }));
    const link = screen.getByPlaceholderText(/t\.me/), save = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.change(link, { target: { value: "https://t.me/news/5" } });
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled());
    expect(link).toHaveValue("https://t.me/news/5");
    save();
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(undefined, { telegramPostUrl: "https://t.me/news/5" }));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("names another placement of the same deal in the overlap warning", () => {
    show(placementView(deal("PLACEMENT"), "when", { overlap: { channelId: "news", at: Date.parse("2030-03-01T10:30:00.000Z"), until: 0, title: "", own: true } }));
    expect(screen.getByText("Time on top overlaps").parentElement).toHaveTextContent("News, 1 Mar 10:30: another placement of this deal");
  });
});
