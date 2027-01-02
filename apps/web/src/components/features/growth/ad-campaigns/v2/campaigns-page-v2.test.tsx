import "@/components/ui/v2/dialog-test";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { renderInRussian } from "@/test/render-with-i18n";

const state = vi.hoisted(() => ({ section: "campaigns", design: "v2" }));
const replace = vi.hoisted(() => vi.fn());
const reads = vi.hoisted(() => vi.fn());
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: state.design, theme: "light" } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ad-campaigns", useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams({ section: state.section }),
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }) }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "USD" }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/features/growth/ad-campaigns/ads-header-actions", () => ({ AdsHeaderActions: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/features/growth/ad-campaigns/use-promo-deep-link", () => ({ usePromoDeepLink: () => ({}) }));
vi.mock("@/components/features/growth/ad-campaigns/use-ads-workspace-reads", () => ({ useAdsWorkspaceReads: reads }));

import AdsPage from "@/app/(internal)/(growth)/ad-campaigns/page";
import PromosPage from "@/app/(internal)/(growth)/promos/page";

const show = () => renderInRussian(<QueryClientProvider client={new QueryClient()}><AdsPage /></QueryClientProvider>);

beforeEach(() => {
  state.section = "campaigns";
  state.design = "v2";
  replace.mockReset();
  localStorage.clear();
  reads.mockReset().mockReturnValue({ channels: [], channelNetworks: [], data: { items: [], pagination: { page: 1, pageSize: 5, total: 0, totalPages: 1 } }, hypotheses: [], promos: [] });
});

it("keeps hypotheses in advertising tabs and removes promo", () => {
  show();
  expect(screen.getByRole("button", { name: "Создать кампанию" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Ещё" })).toBeNull();
  const tabs = within(screen.getByRole("navigation"));
  expect(tabs.getByRole("link", { name: "Гипотезы" })).toHaveAttribute("href", "/ad-campaigns?section=hypotheses");
  expect(tabs.queryByRole("link", { name: "Промо" })).toBeNull();
});

it("redirects the old promo address", () => {
  state.section = "promo";
  show();
  expect(replace).toHaveBeenCalledWith("/promos");
});

it("shows promo filters without advertising tabs", () => {
  renderInRussian(<QueryClientProvider client={new QueryClient()}><PromosPage /></QueryClientProvider>);
  expect(screen.getByRole("button", { name: "Фильтры" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Кампании" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Гипотезы" })).toBeNull();
});

it.each(["v2", "classic"])("keeps one filters button in the row of the promo tabs in the %s design", (design) => {
  state.design = design;
  renderInRussian(<QueryClientProvider client={new QueryClient()}><PromosPage /></QueryClientProvider>);
  const filters = screen.getByRole("button", { name: "Фильтры" });
  const tabs = screen.getByRole("tablist", { name: "Библиотека промо" });
  expect(filters.closest("[data-promo-tabs-row]")).toContainElement(tabs);
  expect(tabs).not.toContainElement(filters);
  const types = screen.queryByRole("button", { name: "Типы" });
  if (design === "classic") return expect(types).toBeNull();
  // One line at every width: the tabs scroll, the buttons after them keep their place.
  expect(types?.parentElement).toBe(tabs.parentElement);
  expect(types).not.toHaveClass("row-start-2");
  expect(tabs).toHaveClass("min-w-0", "overflow-x-auto");
});

it("keeps advertising tabs on the promo page in the classic design", () => {
  state.design = "classic";
  renderInRussian(<QueryClientProvider client={new QueryClient()}><PromosPage /></QueryClientProvider>);
  expect(screen.getByRole("tab", { name: /кампании/i })).toBeVisible();
  expect(screen.getByRole("tab", { name: /Промо/ })).toHaveAttribute("aria-selected", "true");
});

it.each(["campaigns", "hypotheses"])("keeps one filters button right of the scrolling tabs in %s", (section) => {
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
  for (const section of ["hypotheses"]) {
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
