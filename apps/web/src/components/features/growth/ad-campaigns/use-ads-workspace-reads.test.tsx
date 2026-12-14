import type { PropsWithChildren } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AdsPage from "@/app/(internal)/(growth)/ad-campaigns/page";
import { adCampaignsApi } from "@/lib/api";
import { FinanceDisplayProvider, useFinanceDisplay } from "@/providers/finance-display-provider";
import { renderWithProviders } from "@/test/render-with-providers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ad-campaigns",
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key, locale: "en" }),
  useOptionalI18n: () => null,
}));

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: PropsWithChildren) => (
    <FinanceDisplayProvider userId="campaign-test" workspaceId="workspace" primaryCurrency="UAH" canChoose loadRates={false}>
      <CurrencyControl />
      {children}
    </FinanceDisplayProvider>
  ),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  adCampaignsApi: { listPage: vi.fn() },
  adHypothesesApi: { listPage: vi.fn() },
  promosApi: { listPage: vi.fn() },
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
  expect(await screen.findByText("738.00 UAH")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Switch to USD" }));
  expect(await screen.findByText("18.00 USD")).toBeVisible();
  expect(screen.queryByText("738.00 UAH")).not.toBeInTheDocument();
  expect(adCampaignsApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ displayCurrency: "USD" }));
});
