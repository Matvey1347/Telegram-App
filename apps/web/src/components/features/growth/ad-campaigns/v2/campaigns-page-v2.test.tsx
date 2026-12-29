import "@/components/ui/v2/dialog-test";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { renderInRussian } from "@/test/render-with-i18n";

const state = vi.hoisted(() => ({ section: "campaigns" }));
const reads = vi.hoisted(() => vi.fn());
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ad-campaigns", useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams({ section: state.section }),
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }) }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "USD" }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/features/growth/ad-campaigns/ads-header-actions", () => ({ AdsHeaderActions: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/features/growth/ad-campaigns/use-promo-deep-link", () => ({ usePromoDeepLink: () => ({}) }));
vi.mock("@/components/features/growth/ad-campaigns/use-ads-workspace-reads", () => ({ useAdsWorkspaceReads: reads }));

import AdsPage from "@/app/(internal)/(growth)/ad-campaigns/page";

const show = () => renderInRussian(<QueryClientProvider client={new QueryClient()}><AdsPage /></QueryClientProvider>);

beforeEach(() => {
  state.section = "campaigns";
  localStorage.clear();
  reads.mockReset().mockReturnValue({ channels: [], channelNetworks: [], data: { items: [], pagination: { page: 1, pageSize: 5, total: 0, totalPages: 1 } }, hypotheses: [], promos: [] });
});

it("has no «Ещё» menu: hypotheses and promo are in the tabs", () => {
  show();
  expect(screen.getByRole("button", { name: "Создать кампанию" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Ещё" })).toBeNull();
  const tabs = within(screen.getByRole("navigation"));
  expect(tabs.getByRole("link", { name: "Гипотезы" })).toHaveAttribute("href", "/ad-campaigns?section=hypotheses");
  expect(tabs.getByRole("link", { name: "Промо" })).toHaveAttribute("href", "/ad-campaigns?section=promo");
});

it.each(["campaigns", "hypotheses", "promo"])("keeps one filters button right of the scrolling tabs in %s", (section) => {
  state.section = section;
  show();
  const filters = screen.getByRole("button", { name: "Фильтры" });
  expect(filters.closest("[data-v2-section-tabs]")).toHaveAttribute("data-action");
  expect(filters.closest("nav")).toBeNull();
});

it("filters campaigns in a window and names the active filter in one chip that clears it", async () => {
  show();
  await userEvent.click(screen.getByRole("button", { name: "Фильтры" }));
  const dialog = within(screen.getByRole("dialog", { name: "Фильтры" }));
  await userEvent.type(dialog.getByRole("textbox", { name: "Поиск" }), "осень");
  expect(reads).toHaveBeenLastCalledWith(expect.objectContaining({ deferredSearch: "осень" }));
  await userEvent.click(dialog.getByRole("button", { name: "Готово" }));
  await userEvent.click(screen.getByRole("button", { name: "Очистить: осень" }));
  expect(reads).toHaveBeenLastCalledWith(expect.objectContaining({ deferredSearch: "" }));
  expect(screen.queryByRole("button", { name: /осень/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Фильтры" })).toHaveFocus();
});

it("names the campaigns period only in campaigns: the other lists are not filtered by dates", async () => {
  const client = new QueryClient();
  const page = () => <QueryClientProvider client={client}><AdsPage /></QueryClientProvider>;
  const view = renderInRussian(page());
  await userEvent.click(screen.getByRole("button", { name: "Фильтры" }));
  await userEvent.click(within(screen.getByRole("dialog", { name: "Фильтры" })).getByRole("button", { name: /период/i }));
  await userEvent.click(screen.getByRole("button", { name: "Сегодня" }));
  await userEvent.click(screen.getByRole("button", { name: "Готово" }));
  const chip = () => screen.queryByRole("button", { name: /^Очистить: / });
  expect(chip()).toHaveAccessibleName(/\d{4}/);
  for (const section of ["promo", "hypotheses"]) {
    state.section = section;
    view.rerender(page());
    expect(chip()).toBeNull();
  }
  state.section = "campaigns";
  view.rerender(page());
  await userEvent.click(chip()!);
  expect(chip()).toBeNull();
  expect(reads).toHaveBeenLastCalledWith(expect.objectContaining({ dateFrom: "", dateTo: "" }));
});
