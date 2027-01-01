import type { PropsWithChildren } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdsPage from "@/app/(internal)/(growth)/ad-campaigns/page";
import PromosPage from "@/app/(internal)/(growth)/promos/page";
import { adCampaignsApi, adHypothesesApi, promosApi } from "@/lib/api";
import { renderWithProviders } from "@/test/render-with-providers";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));
const route = vi.hoisted(() => ({ query: "", pathname: "/ad-campaigns" }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(route.query),
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));
const { language } = vi.hoisted(() => ({ language: { russian: false } }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key, locale: language.russian ? "ru" : "en" }),
  useOptionalI18n: () => language.russian ? { t: (key: string) => key, locale: "ru" } : null,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }),
}));
vi.mock("@/components/features/telegram/telegram/telegram-post-preview", () => ({
  TelegramPostPreview: () => <div>Promo preview</div>,
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: PropsWithChildren) => <>{children}</>,
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  adCampaignsApi: { listPage: vi.fn(), remove: vi.fn() },
  adHypothesesApi: { listPage: vi.fn() },
  promosApi: { listPage: vi.fn(), remove: vi.fn() },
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
afterEach(() => {
  vi.clearAllMocks();
  language.russian = false;
  route.query = "";
  route.pathname = "/ad-campaigns";
});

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

it("says in Russian that there are no campaigns or that they did not load", async () => {
  language.russian = true;
  vi.mocked(adCampaignsApi.listPage).mockResolvedValue(page([]) as never);
  const { unmount } = renderWithProviders(<AdsPage />);
  expect(await screen.findByText("Кампаний нет")).toBeInTheDocument();
  unmount();
  vi.mocked(adCampaignsApi.listPage).mockRejectedValue(new Error("boom"));
  renderWithProviders(<AdsPage />);
  expect(await screen.findByText("Не удалось загрузить кампании.")).toBeInTheDocument();
});

it("shows a loader on the promo card while its delete is in flight, and no actions until the server answers", async () => {
  route.pathname = "/promos";
  vi.mocked(promosApi.listPage).mockResolvedValue(page([{ id: "promo-1", title: "Delete promo", text: "Promo text" }]) as never);
  let answer!: () => void;
  vi.mocked(promosApi.remove).mockReturnValue(new Promise<void>((resolve) => { answer = resolve; }) as never);
  renderWithProviders(<PromosPage />);
  await screen.findByText("Promo preview");
  fireEvent.click(screen.getAllByRole("button", { name: /Actions for|ads\.promo_actions_for/ })[0]);
  fireEvent.click(await screen.findByRole("menuitem", { name: /Delete|ads\.promo_action_delete/ }));
  await waitFor(() => expect(promosApi.remove).toHaveBeenCalledWith("promo-1"));
  expect(screen.getByRole("status", { name: "Deleting…" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Actions for|ads\.promo_actions_for/ })).toBeNull();
  answer();
  await waitFor(() => expect(screen.queryByRole("status", { name: "Deleting…" })).toBeNull());
});

it("shows the error and clears the promo loader when deleting the promo is rejected", async () => {
  route.pathname = "/promos";
  vi.mocked(promosApi.listPage).mockResolvedValue(page([{ id: "promo-1", title: "Delete promo", text: "Promo text" }]) as never);
  vi.mocked(promosApi.remove).mockRejectedValue(new Error("boom"));
  renderWithProviders(<PromosPage />);
  await screen.findByText("Promo preview");
  fireEvent.click(screen.getAllByRole("button", { name: /Actions for|ads\.promo_actions_for/ })[0]);
  fireEvent.click(await screen.findByRole("menuitem", { name: /Delete|ads\.promo_action_delete/ }));
  await waitFor(() => expect(promosApi.remove).toHaveBeenCalledWith("promo-1"));
  await waitFor(() => expect(screen.getByText("Failed to delete promo.")).toBeInTheDocument());
  expect(screen.queryByRole("status", { name: "Deleting…" })).toBeNull();
  expect(screen.getByRole("button", { name: /Actions for|ads\.promo_actions_for/ })).toBeInTheDocument();
});
