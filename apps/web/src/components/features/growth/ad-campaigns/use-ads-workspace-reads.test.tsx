import "@/components/ui/v2/dialog-test";
import type { PropsWithChildren } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AdsPage from "@/app/(internal)/(growth)/ad-campaigns/page";
import PromosPage from "@/app/(internal)/(growth)/promos/page";
import { adCampaignsApi, adHypothesesApi, promosApi, telegramAdSalesApi } from "@/lib/api";
import { FinanceDisplayProvider, useFinanceDisplay } from "@/providers/finance-display-provider";
import { renderWithProviders } from "@/test/render-with-providers";

const route = vi.hoisted(() => ({ section: "", design: "classic", pathname: "/ad-campaigns" }));

vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: route.design } }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams({ section: route.section }),
}));

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key, locale: "en" }),
  useOptionalI18n: () => ({ t: (key: string) => key, locale: "en" }),
}));

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: PropsWithChildren) => (
    <FinanceDisplayProvider userId="campaign-test" workspaceId="workspace" primaryCurrency="UAH" canChoose loadRates={false}>
      <CurrencyControl />
      {children}
    </FinanceDisplayProvider>
  ),
}));

vi.mock("@/components/features/telegram/telegram/telegram-post-preview", () => ({ TelegramPostPreview: () => null }));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  adCampaignsApi: { listPage: vi.fn() },
  adHypothesesApi: { listPage: vi.fn() },
  promosApi: { listPage: vi.fn(), leadTypes: vi.fn() },
  telegramAdSalesApi: { searchAdvertisers: vi.fn() },
  currenciesApi: { getSettings: async () => null, listLatestRates: async () => [] },
  telegramChannelNetworksApi: { list: async () => [] },
  telegramChannelsApi: { select: async () => [] },
  workspacesApi: { selected: async () => null },
}));

function CurrencyControl() {
  const { setCurrency } = useFinanceDisplay();
  return <button onClick={() => setCurrency("USD")}>Switch to USD</button>;
}

it("renders a new server valuation when the currency changes inside the app shell", async () => {
  vi.mocked(adCampaignsApi.listPage).mockImplementation(async (params) => ({
    items: [{
      id: "campaign", title: "Test campaign", telegramChannelId: "channel",
      price: 18, currency: "USD", priceInPrimaryCurrency: 738,
      exchangeRateToPrimary: 41, joinedCount: 0, advertisingChannels: [],
      resultMoney: {
        currency: params?.displayCurrency ?? "UAH", rateUnavailable: false,
        spend: params?.displayCurrency === "USD" ? 18 : 738, cpa: null, peakCpa: null, kpi: null,
      },
    }],
    pagination: { page: 1, pageSize: 5, totalItems: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
  }));
  renderWithProviders(<AdsPage />);
  expect(await screen.findByText("738грн")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Switch to USD" }));
  expect(await screen.findByText("18 USD")).toBeVisible();
  expect(screen.queryByText("738грн")).not.toBeInTheDocument();
  expect(adCampaignsApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ displayCurrency: "USD" }));
});

const emptyPage = {
  items: [],
  pagination: { page: 1, pageSize: 48, totalItems: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
};

it("applies the v2 Promo tab selectors to the server list and clears the active client", async () => {
  route.section = "";
  route.design = "v2";
  route.pathname = "/promos";
  vi.mocked(promosApi.listPage).mockResolvedValue(emptyPage);
  vi.mocked(promosApi.leadTypes).mockResolvedValue(["Sports"]);
  vi.mocked(telegramAdSalesApi.searchAdvertisers).mockResolvedValue([
    { id: "client-1", displayName: "Anna", telegramUsername: "anna" } as never,
  ]);
  renderWithProviders(<PromosPage />);
  const trigger = screen.getByRole("button", { name: "common.filters" });
  fireEvent.click(screen.getByRole("tab", { name: "ads.promo_tab_client" }));
  fireEvent.click(trigger);
  let dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByText("ads.channel_source")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "ads.promo_field_client: ads.promo_no_client" }));
  fireEvent.change(within(dialog).getByPlaceholderText("ads.promo_client_search"), { target: { value: "Anna" } });
  fireEvent.click(await within(dialog).findByRole("button", { name: /Anna/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "common.done" }));
  await waitFor(() => expect(promosApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({
    page: 1, isClient: true, advertiserId: "client-1", telegramChannelIds: undefined,
  })));
  fireEvent.click(screen.getByRole("button", { name: "common.clear: Anna" }));
  expect(trigger).toHaveFocus();
  await waitFor(() => expect(promosApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({
    isClient: true, advertiserId: undefined,
  })));
  fireEvent.click(screen.getByRole("tab", { name: "ads.promo_tab_leads" }));
  fireEvent.click(trigger);
  dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByText("ads.channel_source")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "ads.promo_types" }));
  fireEvent.click(await within(dialog).findByRole("button", { name: "Sports" }));
  await waitFor(() => expect(promosApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({
    isLeads: true, leadType: "Sports", advertiserId: undefined, telegramChannelIds: undefined,
  })));
});

it("groups every page of «Заливы» by type, with counts of the whole list and no pages", async () => {
  route.section = "promo";
  route.design = "v2";
  vi.mocked(promosApi.leadTypes).mockResolvedValue([]);
  const lead = (id: string, type: string) => ({ id, title: id, text: id, isLeads: true, leadTypes: [type] }) as never;
  vi.mocked(promosApi.listPage).mockImplementation(async (params) => ({
    items: params?.page === 2 ? [lead("c", "News")] : [lead("a", "News"), lead("b", "Sales")],
    pagination: { ...emptyPage.pagination, page: params?.page ?? 1, totalItems: 3, totalPages: 2 },
  }));
  renderWithProviders(<AdsPage />);
  fireEvent.click(screen.getByRole("tab", { name: "ads.promo_tab_leads" }));
  expect(await screen.findByRole("button", { name: "News 2" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "Sales 1" })).toBeVisible();
});

it("retains the Hypotheses channel control and applies search through the v2 dialog", async () => {
  route.section = "hypotheses";
  route.design = "v2";
  route.pathname = "/ad-campaigns";
  vi.mocked(adHypothesesApi.listPage).mockResolvedValue(emptyPage);
  renderWithProviders(<AdsPage />);
  fireEvent.click(screen.getByRole("button", { name: "common.filters" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("ads.channel_source")).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "ads.channel_source" })).toBeVisible();
  fireEvent.change(within(dialog).getByPlaceholderText("ads.hypothesis_search"), { target: { value: "test" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "common.done" }));
  expect(screen.getByRole("button", { name: "common.clear: test" })).toBeVisible();
  await waitFor(() => expect(adHypothesesApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: "test" })));
});
