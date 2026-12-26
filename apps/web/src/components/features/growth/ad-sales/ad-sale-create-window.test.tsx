import type { ComponentProps, ReactNode } from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { I18nProvider } from "@/providers/i18n-provider";
import { AdSaleCreateWindow } from "./ad-sale-create-window";
import type { AdSalesCheckoutDialogs } from "./ad-sales-checkout-dialogs";
import { useAdSaleWindowData } from "./use-ad-sale-window";

const api = vi.hoisted(() => {
  const ok = <T,>(value: T) => vi.fn().mockResolvedValue(value);
  return {
    me: ok({ workspace: { timezone: "Europe/Kyiv" } }),
    settings: ok({ primaryCurrency: "UAH" }),
    accounts: ok([{ id: "cash" }]),
    channels: ok([{ id: "city", title: "City", canPostMessages: true }, { id: "read-only", title: "Other", canPostMessages: false }]),
    networks: ok([{ id: "net", channels: [{ id: "city" }, { id: "read-only" }] }]),
    connection: ok({ connected: true, botUsername: "bot", currentWorkspaceId: "w1" }),
    products: ok({ city: [{ id: "format" }] }),
    checkout: vi.fn(),
  };
});
vi.mock("@/lib/api", () => ({
  authApi: { me: api.me },
  currenciesApi: { getSettings: api.settings },
  accountsApi: { list: api.accounts },
  telegramChannelsApi: { select: api.channels },
  telegramChannelNetworksApi: { list: api.networks },
  telegramSystemBotApi: { connection: api.connection },
  telegramAdSalesApi: { listProductsByChannels: api.products, checkoutSaleWorkflow: api.checkout },
}));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({ pending: false, run: async (action: () => Promise<unknown>) => ({ status: "success", value: await action() }) }),
}));
type DialogProps = ComponentProps<typeof AdSalesCheckoutDialogs>;
const seen = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("./ad-sales-checkout-dialogs", () => ({
  AdSalesCheckoutDialogs: (props: DialogProps) => {
    seen.props = props;
    return props.adSaleModalOpen ? <div role="dialog" aria-label="New sale"><button type="button" onClick={() => props.setAdSaleModalOpen(false)}>Cancel</button></div> : null;
  },
}));

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = (queryClient = client()) => function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
};
const props = () => seen.props as DialogProps;

describe("«Продал рекламу» over any page", () => {
  beforeEach(() => {
    for (const mock of Object.values(api)) mock.mockClear();
    localStorage.clear();
  });

  it("asks the server for nothing but the currency until the window is open", async () => {
    const closed = renderHook(() => useAdSaleWindowData(false), { wrapper: wrapper() });
    await waitFor(() => expect(closed.result.current.settings).toEqual({ primaryCurrency: "UAH" }));
    for (const request of [api.me, api.accounts, api.channels, api.networks, api.connection]) expect(request).not.toHaveBeenCalled();
    renderHook(() => useAdSaleWindowData(true), { wrapper: wrapper() });
    await waitFor(() => expect(api.connection).toHaveBeenCalledOnce());
    for (const request of [api.me, api.accounts, api.channels, api.networks]) expect(request).toHaveBeenCalledOnce();
  });

  it("fills the channel, the day and the workspace time of the free place, and sells only where posting is allowed", async () => {
    const onClose = vi.fn();
    render(<AdSaleCreateWindow slot={{ channelId: "city", at: "2026-12-22T16:30:00.000Z" }} onClose={onClose} />, { wrapper: wrapper() });
    // The time of the place depends on the workspace timezone, so the window waits for it.
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByRole("dialog", { name: "New sale" });
    expect(props().adSaleSeedSlot).toMatchObject({ channelId: "city", time: "18:30", scheduledAt: "2026-12-22T12:00:00.000Z", timezone: "Europe/Kyiv" });
    await waitFor(() => expect(props().productsByChannelId).toEqual({ city: [{ id: "format" }] }));
    expect(props().channels.map((channel) => channel.id)).toEqual(["city"]);
    expect(props().networks.map((network) => network.channels.map((channel) => channel.id))).toEqual([["city"]]);
    expect(props()).toMatchObject({ workspaceTimezone: "Europe/Kyiv", systemBotConnected: true, systemBotUsername: "bot", accounts: [{ id: "cash" }] });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens at once without a place, and a saved sale refreshes the lists of the page under the window", async () => {
    const queryClient = client();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    render(<AdSaleCreateWindow slot={null} onClose={vi.fn()} />, { wrapper: wrapper(queryClient) });
    expect(screen.getByRole("dialog", { name: "New sale" })).toBeVisible();
    expect(props().adSaleSeedSlot).toBeNull();
    const sale = { id: "sale-1", placements: [{ id: "p1", telegramChannelId: "city" }] };
    api.checkout.mockResolvedValue({ sale, failures: [], summary: { successful: 1, failed: 0, skipped: 0 } });
    const payload = { placements: [{ channelId: "city", postPlan: "LATER" }], paymentCurrency: "UAH", financeSkipped: true };
    await expect(props().submitAdSale!(payload as never)).resolves.toMatchObject({ sale });
    expect(api.checkout).toHaveBeenCalledOnce();
    expect(api.checkout.mock.calls[0][0].placements).toEqual([expect.objectContaining({ postPlan: "LATER" })]);
    // The board of the main page and the publication calendar read under this key.
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: telegramPublicationScheduleKeys.calendarRoot() }));
  });

  // #9888: the server answers 403 to a member without access to the accounts.
  it("opens for a member who may not see the accounts, and does not wait for them", async () => {
    api.accounts.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { response: { status: 403 } }));
    render(<AdSaleCreateWindow slot={null} onClose={vi.fn()} />, { wrapper: wrapper() });
    expect(screen.getByRole("dialog", { name: "New sale" })).toBeVisible();
    await waitFor(() => expect(props().channels).toHaveLength(1));
    expect(props().accounts).toEqual([]);
    expect(props().submitting).toBe(false);
  });

  // #9888: a sale paid later that is sent early waits for its account, but never for good.
  it("joins the accounts that are still coming, and gives an empty list when they are refused or do not come", async () => {
    let answer: (list: { id: string }[]) => void = () => undefined;
    api.accounts.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const coming = renderHook(() => useAdSaleWindowData(true), { wrapper: wrapper() });
    const list = coming.result.current.loadAccounts();
    answer([{ id: "cash" }]);
    await expect(list).resolves.toEqual([{ id: "cash" }]);
    expect(api.accounts).toHaveBeenCalledOnce();
    api.accounts.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { response: { status: 403 } }));
    const refused = renderHook(() => useAdSaleWindowData(true), { wrapper: wrapper() });
    await expect(refused.result.current.loadAccounts()).resolves.toEqual([]);
    // The refusal is known now and is not asked for again.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await expect(refused.result.current.loadAccounts()).resolves.toEqual([]);
    expect(api.accounts).toHaveBeenCalledTimes(2);
    vi.useFakeTimers();
    try {
      api.accounts.mockImplementationOnce(() => new Promise(() => undefined));
      const silent = renderHook(() => useAdSaleWindowData(true), { wrapper: wrapper() });
      const empty = silent.result.current.loadAccounts();
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(empty).resolves.toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("sends the feed and the hours on top chosen for each ad", async () => {
    render(<AdSaleCreateWindow slot={null} onClose={vi.fn()} />, { wrapper: wrapper() });
    api.checkout.mockResolvedValue({ sale: { id: "sale-1", placements: [] }, failures: [], summary: { successful: 1, failed: 0, skipped: 0 } });
    const placements = [{ productId: "feed:48", topMinutes: 180 }, { productId: "format", topMinutes: 120 }, { productId: "format" }]
      .map((format) => ({ ...format, channelId: "city" }));
    await props().submitAdSale!({ placements, paymentCurrency: "UAH", financeSkipped: true } as never);
    const sent = JSON.parse(JSON.stringify(api.checkout.mock.calls[0][0].placements));
    expect(sent).toEqual([
      expect.objectContaining({ telegramAdProductId: null, feedDurationHours: 48, topDurationMinutes: 180 }),
      expect.objectContaining({ telegramAdProductId: "format", topDurationMinutes: 120 }),
      { telegramChannelId: "city", telegramAdProductId: "format", currency: "UAH" },
    ]);
  });

  it("says in the language of the owner that the deal is saved without the chosen post", async () => {
    render(<I18nProvider initialLocale="ru"><AdSaleCreateWindow slot={null} onClose={vi.fn()} /></I18nProvider>, { wrapper: wrapper() });
    await screen.findByRole("dialog", { name: "New sale" });
    api.checkout.mockRejectedValueOnce(Object.assign(new Error("server text"), { code: "AD_SALE_SAVED_WITHOUT_THIS_POST" }));
    await expect(props().submitAdSale!({ placements: [], paymentCurrency: "UAH", financeSkipped: true } as never)).rejects.toThrow("Сделка уже сохранена без этого поста, откройте её и добавьте пост.");
  });
});
