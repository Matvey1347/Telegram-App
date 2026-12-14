import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { adCampaignsApi } from "@/lib/api";
import { FinanceDisplayProvider, useFinanceDisplay } from "@/providers/finance-display-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { useAdsWorkspaceReads } from "./use-ads-workspace-reads";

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

function Results() {
  const { setCurrency } = useFinanceDisplay();
  const pagination = { page: 1, pageSize: 10 };
  const { data } = useAdsWorkspaceReads({
    viewMode: "campaigns", createOpen: false, editing: null, hypothesisFormOpen: false,
    campaignsPagination: pagination, hypothesesPagination: pagination, promosPagination: pagination,
    deferredSearch: "", channelScopeFilter: "", promoTab: "active",
    dateFrom: "", dateTo: "", sort: "date_desc",
  });
  return <button onClick={() => setCurrency("USD")}>{data?.items[0]?.resultMoney?.spend}</button>;
}

it("requests and renders a new server valuation when the display currency changes", async () => {
  vi.mocked(adCampaignsApi.listPage).mockImplementation(async (params) => ({
    items: [{ resultMoney: { spend: params?.displayCurrency === "UAH" ? 738 : 18 } }],
  }) as Awaited<ReturnType<typeof adCampaignsApi.listPage>>);
  renderWithProviders(
    <FinanceDisplayProvider userId="campaign-test" workspaceId="workspace" primaryCurrency="UAH" canChoose loadRates={false}>
      <Results />
    </FinanceDisplayProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "738" }));
  expect(await screen.findByRole("button", { name: "18" })).toBeVisible();
  expect(adCampaignsApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ displayCurrency: "USD" }));
});
