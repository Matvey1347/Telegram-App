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

async function openDeleteModal() {
  renderWithProviders(<AdsPage />);
  await screen.findByText("Delete me");
  fireEvent.click(screen.getAllByRole("button", { name: "Actions for Delete me" })[0]);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete campaign" }));
  return screen.findByRole("button", { name: /^Delete$/ });
}

it("keeps the delete window open without a loading toast when deleting fails", async () => {
  vi.mocked(adCampaignsApi.remove).mockRejectedValue(new Error("boom"));
  fireEvent.click(await openDeleteModal());
  await waitFor(() => expect(adCampaignsApi.remove).toHaveBeenCalledWith("campaign"));
  expect(screen.queryByText("Processing")).toBeNull();
  await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
  expect(screen.getByRole("button", { name: /^Delete$/ })).toBeEnabled();
});

it("shows the loader while deleting and closes the window on success", async () => {
  let release!: () => void;
  vi.mocked(adCampaignsApi.remove).mockReturnValue(new Promise<void>((resolve) => { release = resolve; }) as never);
  fireEvent.click(await openDeleteModal());
  await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
  expect(screen.queryByText("Processing")).toBeNull();
  release();
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Delete$/ })).toBeNull());
});
