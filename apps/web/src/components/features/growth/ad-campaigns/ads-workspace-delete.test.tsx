import type { PropsWithChildren } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdsPage from "@/app/(internal)/(growth)/ad-campaigns/page";
import { adCampaignsApi, adHypothesesApi, promosApi } from "@/lib/api";
import { renderWithProviders } from "@/test/render-with-providers";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ad-campaigns",
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key, locale: "en" }),
  useOptionalI18n: () => null,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: PropsWithChildren) => <>{children}</>,
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  adCampaignsApi: { listPage: vi.fn(), remove: vi.fn() },
  adHypothesesApi: { listPage: vi.fn() },
  promosApi: { listPage: vi.fn() },
  currenciesApi: { getSettings: async () => null, listLatestRates: async () => [] },
  telegramChannelNetworksApi: { list: async () => [] },
  telegramChannelsApi: { select: async () => [] },
  workspacesApi: { selected: async () => null },
}));

const page = (items: unknown[]) => ({
  items,
  pagination: { page: 1, pageSize: 5, totalItems: items.length, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
});

beforeEach(() => {
  vi.mocked(adCampaignsApi.listPage).mockResolvedValue(page([{
    id: "campaign", title: "Delete me", telegramChannelId: "channel", price: 1, currency: "UAH",
    priceInPrimaryCurrency: 1, exchangeRateToPrimary: 1, joinedCount: 0, advertisingChannels: [],
    resultMoney: { currency: "UAH", rateUnavailable: false, spend: 1, cpa: null, peakCpa: null, kpi: null },
  }]) as never);
  vi.mocked(adHypothesesApi.listPage).mockResolvedValue(page([]) as never);
  vi.mocked(promosApi.listPage).mockResolvedValue(page([]) as never);
});
afterEach(() => vi.clearAllMocks());

async function clickDelete() {
  renderWithProviders(<AdsPage />);
  await screen.findByText("Delete me");
  fireEvent.click(screen.getAllByRole("button", { name: "Actions for Delete me" })[0]);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete campaign" }));
}

it("deletes the campaign straight from the menu, with no confirmation dialog", async () => {
  vi.mocked(adCampaignsApi.remove).mockResolvedValue(undefined as never);
  await clickDelete();
  await waitFor(() => expect(adCampaignsApi.remove).toHaveBeenCalledWith("campaign"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Delete$/ })).toBeNull();
});

it("shows no dialog or loading toast when deleting fails", async () => {
  vi.mocked(adCampaignsApi.remove).mockRejectedValue(new Error("boom"));
  await clickDelete();
  await waitFor(() => expect(adCampaignsApi.remove).toHaveBeenCalledWith("campaign"));
  expect(screen.queryByText("Processing")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(screen.getByText("Failed to delete campaign.")).toBeInTheDocument());
  expect(screen.queryByText("Удалено.")).toBeNull();
  expect(screen.queryByText("Deleted.")).toBeNull();
});

it("opens v2 campaigns in table view without the encyclopedia", async () => {
  const tabs = await import("@/components/layout/v2/section-tabs");
  const v2 = vi.spyOn(tabs, "useIsV2").mockReturnValue(true);
  try {
    renderWithProviders(<AdsPage />);
    expect(await screen.findByRole("table")).toHaveTextContent("Per subscriber");
    expect(screen.queryByRole("button", { name: "Creative encyclopedia" })).toBeNull();
  } finally {
    v2.mockRestore();
  }
});
