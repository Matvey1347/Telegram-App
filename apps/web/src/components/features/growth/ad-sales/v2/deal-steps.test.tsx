import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";
import { ApplyAllView } from "./apply-all-view";
import { MoneyStep, PlacementsStep } from "./deal-steps";
import { NewPaymentView, PaymentView } from "./payment-views";
import { withSharedTime } from "./placement-draft";
import { PlacementRows } from "./placement-rows";
import { PlacementView } from "./placement-view";
import { dealAccess } from "./use-deal-access";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));

const placement = { id: "p", telegramChannelId: "news", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", status: "RESERVED", agreedPrice: "10",
  recommendedPrice: "12", paidAllocatedAmount: "4", currency: "USD", telegramAdProductId: "f", topDurationMinutesSnapshot: 60, feedDurationHoursSnapshot: 24 } as unknown as TelegramAdSale["placements"][number];
const deal = (dealKind: "PLACEMENT" | "LEADS", paid = "4") => ({ id: "a", dealKind, status: "CONFIRMED", settlementCurrency: "USD", totalAgreedAmount: "10", totalPaidAmount: paid,
  outstandingAmount: "6", placements: [placement], payments: paid === "0" ? [] : [{ id: "pay", status: "ACTIVE", amount: paid, currency: "USD", allocations: [{ telegramAdSalePlacementId: "p", amount: paid }] }] }) as unknown as TelegramAdSale;
const draft = { id: "p", date: "2030-03-01", time: "10:00", timezone: "UTC", agreedPrice: "10", telegramAdProductId: "f" } as PlacementDraft;
const channels = new Map([["news", { id: "news", title: "News" } as TelegramChannel]]);
const overview = (sale: TelegramAdSale, extra: Partial<DealOverviewProps> = {}) => ({ sale, drafts: [draft], channels, productsByChannelId: {}, payments: [], paymentTimezone: "UTC",
  accounts: [{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[], onPlacement: vi.fn(), onSave: vi.fn(), ...extra }) as unknown as DealOverviewProps;
const show = (node: ReactNode) => render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
  <QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>);
const placementView = (sale: TelegramAdSale, part: "price" | "post" | "when" | "where", extra: object = {}) => <PlacementView part={part} sale={sale} placement={sale.placements[0]} draft={draft} currency="USD"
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
    const { unmount } = show(<MoneyStep overview={overview(deal("PLACEMENT"), { drafts: [{ ...draft, agreedPrice: "" }] })} canPay dirty={false} onView={vi.fn()} />);
    expect(row()).toHaveTextContent("News0 USD");
    unmount();
    show(<MoneyStep overview={overview(deal("PLACEMENT"), { freeDeal: true })} canPay dirty={false} onView={vi.fn()} />);
    expect(row()).toHaveTextContent("News0 USD");
  });
});

describe("the money step", () => {
  const paid = { id: "pay", accountId: "usd", amount: "4", currency: "USD", paidDate: "2030-02-01", paidTime: "10:00", notes: "advance" };
  const money = (canPay: boolean, payments: object[] = [paid]) => show(<MoneyStep canPay={canPay} dirty={false} onView={vi.fn()} onNewPayment={vi.fn()}
    overview={overview(deal("LEADS"), { payments: payments as never, onFreeDeal: vi.fn(), leadFields: <input aria-label="Lead count" /> })} />);

  it("draws income as money does: up to the right, without a plate", () => {
    const { container } = money(true);
    expect(screen.getByRole("button", { name: /advance/ }).querySelector("[data-kind=income] .lucide-arrow-up-right")).toBeInTheDocument();
    expect(container.querySelector(".lucide-arrow-down-left")).toBeNull();
  });

  it("only tells about payments to a member who may not record them", () => {
    const { unmount } = money(true);
    expect(screen.getByRole("button", { name: "One more payment" })).toBeInTheDocument();
    expect(screen.getByLabelText("Lead count")).toBeEnabled();
    unmount();
    money(false);
    expect(screen.getByText(/advance/)).toHaveTextContent("+4 USD");
    expect(screen.queryByRole("button", { name: /advance|payment/i })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByLabelText("Lead count")).toBeDisabled();
  });

  it("reads the rights the server asks for", () => {
    const can = (...permissionKeys: string[]) => dealAccess({ isOwner: false, permissionKeys }, false);
    expect(can("adSales.sales.view")).toEqual({ edit: false, pay: false, remove: false });
    expect(can("adSales.sales.registerPayment")).toEqual({ edit: false, pay: false, remove: false });
    expect(can("adSales.sales.editOwn", "adSales.sales.deleteAny")).toEqual({ edit: true, pay: false, remove: false });
    expect(can("adSales.sales.registerPayment", "adSales.sales.deleteAny")).toEqual({ edit: false, pay: false, remove: true });
    expect(can("adSales.sales.editAny", "adSales.sales.registerPayment")).toEqual({ edit: true, pay: true, remove: false });
    expect(dealAccess(undefined, true).edit).toBe(false);
    // The server deletes only the member's own deal by this right.
    const own = { isOwner: false, permissionKeys: ["adSales.sales.registerPayment", "adSales.sales.deleteOwn"] };
    expect([dealAccess(own, false).remove, dealAccess(own, true).remove]).toEqual([false, true]);
  });

  it("does not mix currencies in what is left", () => {
    const old = { ...deal("LEADS"), payments: [{ id: "a", status: "ACTIVE", amount: "4", currency: "USD" }, { id: "b", status: "ACTIVE", amount: "5", currency: "EUR" }] } as unknown as TelegramAdSale;
    show(<NewPaymentView overview={overview(old)} onSubmit={vi.fn()} />);
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "1" } });
    expect(screen.queryByText(/left/i)).toBeNull();
  });

  it("calls the rest of a placement paid partly in euros neither dollars nor a debt", () => {
    const part = (amount: string, currency: string) => ({ id: currency, status: "ACTIVE", amount, currency, allocations: [{ telegramAdSalePlacementId: "p", amount }] });
    const mixed = { ...deal("LEADS"), placements: [{ ...placement, paidAllocatedAmount: "9" }], payments: [part("4", "USD"), part("5", "EUR")] } as unknown as TelegramAdSale;
    const { unmount } = show(placementView(mixed, "price"));
    expect(screen.queryByText("Left to receive")).toBeNull();
    unmount();
    show(<PaymentView overview={overview(mixed)} payment={{ ...paid, id: "USD" } as never} dirty={false} />);
    expect(screen.getByText(/of 10 USD/)).toHaveTextContent("4 USD + 5 EUR of 10 USD");
  });
});

describe("one time for all placements", () => {
  const ahead = (id: string, timezone: string, scheduledAt = "2030-03-01T10:00:00.000Z") => ({ ...placement, id, timezone, scheduledAt });
  const sale = (...placements: object[]) => ({ ...deal("PLACEMENT"), placements }) as unknown as TelegramAdSale;

  it("is one moment on every clock", () => {
    const kyiv = { ...draft, date: "2030-03-01", time: "12:00", timezone: "Europe/Kyiv" };
    expect(withSharedTime(kyiv, { time: "18:30" }, "Europe/Warsaw")).toMatchObject({ date: "2030-03-01", time: "19:30", timezone: "Europe/Kyiv" });
    expect(withSharedTime(kyiv, { date: "2030-03-02", time: "23:30" }, "Europe/Warsaw")).toMatchObject({ date: "2030-03-03", time: "00:30" });
    // Only the date is typed: the placement keeps its moment of the day.
    expect(withSharedTime(kyiv, { date: "2030-03-05" }, "Europe/Warsaw")).toMatchObject({ date: "2030-03-05", time: "12:00" });
    expect(withSharedTime(kyiv, { time: "18:30" })).toMatchObject({ time: "18:30" });
    expect(withSharedTime(kyiv, { time: "18:" }, "Europe/Warsaw")).toMatchObject({ date: "2030-03-01", time: "18:" });
  });

  it("names the clock when zones differ, and leaves a passed placement alone", () => {
    const onSave = vi.fn(async () => undefined);
    const mixed = sale(ahead("w", "Europe/Warsaw"), ahead("k", "Europe/Kyiv"), ahead("past", "Europe/Kyiv", "2020-01-01T10:00:00.000Z"));
    const { unmount } = show(<ApplyAllView overview={overview(mixed, { paymentTimezone: "Europe/Warsaw" })} onSave={onSave} />);
    expect(screen.getByText(/not out yet: 2/)).toBeInTheDocument();
    expect(screen.getByText(/by Europe\/Warsaw/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Time for all"), { target: { value: "18:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply to all" }));
    expect(onSave).toHaveBeenCalledWith({ time: "18:30", timezone: "Europe/Warsaw", placementIds: ["w", "k"] });
    unmount();
    show(<ApplyAllView overview={overview(sale(ahead("w", "Europe/Warsaw"), ahead("x", "Europe/Warsaw")))} onSave={onSave} />);
    expect(screen.queryByText(/different time zones/)).toBeNull();
  });

  it("is not offered when only one placement is ahead", () => {
    show(<PlacementsStep overview={overview(sale(ahead("w", "UTC"), ahead("past", "UTC", "2020-01-01T10:00:00.000Z")))} part="when" onView={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /for all/ })).toBeNull();
  });
});

describe("placement steps", () => {
  const booked = () => screen.queryByText("booked");
  const missed = { ...deal("PLACEMENT"), placements: [{ ...placement, status: "MISSED" }] } as unknown as TelegramAdSale;
  it.each(["where", "when", "price", "post"] as const)("does not say «booked» on the «%s» screen, and still says what went wrong", (part) => {
    const { unmount } = show(placementView(deal("PLACEMENT"), part));
    expect(booked()).toBeNull();
    unmount();
    show(placementView(missed, part));
    // The line and the pill say the same.
    expect(screen.getAllByText("not published")).toHaveLength(2);
  });

  it.each(["where", "when", "post"] as const)("does not say «booked» in the list of the «%s» step", (part) => {
    show(<PlacementsStep overview={overview(deal("PLACEMENT"))} part={part} onView={vi.fn()} />);
    expect(screen.getByRole("button", { name: /^News/ })).toBeInTheDocument();
    expect(booked()).toBeNull();
  });

  it("does not say «booked» under the price of the payment step", () => {
    show(<MoneyStep overview={overview(deal("PLACEMENT"))} canPay dirty={false} onView={vi.fn()} />);
    expect(screen.getByRole("button", { name: /^News/ })).toBeInTheDocument();
    expect(booked()).toBeNull();
  });

  it("names the format by the hours it was sold with, also when another feed is chosen", () => {
    const sold = { ...deal("PLACEMENT"), placements: [{ ...placement, topDurationMinutesSnapshot: 120, feedDurationHoursSnapshot: 48 }] } as unknown as TelegramAdSale;
    const products = [{ id: "f", name: "1/48", feedDurationHours: 48 }, { id: "g", name: "1/72", feedDurationHours: 72 }] as never;
    const step = (chosen: string) => {
      const drafts = [{ ...draft, telegramAdProductId: chosen, topDurationMinutes: 120 }];
      const { container, unmount } = show(<>{placementView(sold, "when", { products, draft: drafts[0] })}
        <PlacementRows {...overview(sold, { drafts, productsByChannelId: { news: products } })} /></>);
      const seen = [screen.getByRole("button", { pressed: true }).textContent, container.querySelector(".nx-line")?.textContent];
      unmount();
      return seen;
    };
    expect(step("f")).toEqual(["2/48", expect.stringContaining("· 2/48")]);
    expect(step("g")).toEqual(["2/72", expect.stringContaining("· 2/72")]);
  });

  it("does not call a missing post a problem", () => {
    show(<PlacementsStep overview={overview(deal("PLACEMENT"))} part="when" onView={vi.fn()} />);
    expect(screen.getByRole("button", { name: /^News/ })).not.toHaveTextContent(/post/i);
  });

  it("says that a waiting post goes with its placement and leaves a published one alone", () => {
    const cancelling = (post: object) => show(placementView({ ...deal("PLACEMENT", "0"), placements: [{ ...placement, ...post }] } as unknown as TelegramAdSale, "where"));
    const { unmount } = cancelling({});
    expect(screen.getByRole("button", { name: "Cancel placement" })).toBeEnabled();
    expect(screen.queryByText(/scheduled post will be deleted/)).toBeNull();
    unmount();
    const waiting = cancelling({ managedPostId: "m" });
    expect(screen.getByRole("button", { name: "Cancel placement" })).toBeEnabled();
    expect(screen.getByText(/its scheduled post will be deleted/)).toBeInTheDocument();
    waiting.unmount();
    cancelling({ managedPostId: "m", telegramPostId: "t" });
    expect(screen.getByRole("button", { name: "Cancel placement" })).toBeDisabled();
    expect(screen.getByText(/delete the post on the channel's posts page first/)).toBeInTheDocument();
  });

  it("saves the published post chosen from the channel", async () => {
    const onSave = vi.fn(async () => true);
    show(placementView(deal("PLACEMENT"), "post", { onSave, onLoadPosts: async () => [{ id: "tg-1", title: "Autumn sale", publishedAt: "2030-01-01T00:00:00.000Z" }] }));
    fireEvent.click(screen.getByRole("radio", { name: /^Published post/ }));
    fireEvent.click(screen.getByRole("button", { name: "Published post" }));
    fireEvent.click(await screen.findByRole("option", { name: "Autumn sale" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith(undefined, { telegramPostId: "tg-1" }));
  });

  it("says until when an earlier ad stays on top", () => {
    show(placementView(deal("PLACEMENT"), "when", { overlap: { channelId: "news", at: 0, until: Date.parse("2030-03-02T09:00:00.000Z"), title: "", carried: true } }));
    expect(screen.getByText("Time on top overlaps").parentElement).toHaveTextContent("News: an earlier ad stays on top until 2 Mar 09:00");
  });

  it("keeps the link of a refused save for the next try", async () => {
    const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    show(placementView(deal("PLACEMENT"), "post", { onSave }));
    fireEvent.click(screen.getByRole("radio", { name: /^Published post/ }));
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

  it("keeps the chosen published post of a refused save for the next try", async () => {
    const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    show(placementView(deal("PLACEMENT"), "post", { onSave, onLoadPosts: async () => [{ id: "tg-1", title: "Autumn sale", publishedAt: "2030-01-01T00:00:00.000Z" }] }));
    fireEvent.click(screen.getByRole("radio", { name: /^Published post/ }));
    fireEvent.click(screen.getByRole("button", { name: "Published post" }));
    fireEvent.click(await screen.findByRole("option", { name: "Autumn sale" }));
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled());
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith(undefined, { telegramPostId: "tg-1" });
  });

  it("names another placement of the same deal in the overlap warning", () => {
    show(placementView(deal("PLACEMENT"), "when", { overlap: { channelId: "news", at: Date.parse("2030-03-01T10:30:00.000Z"), until: 0, title: "", own: true } }));
    expect(screen.getByText("Time on top overlaps").parentElement).toHaveTextContent("News, 1 Mar 10:30: another placement of this deal");
  });
});
