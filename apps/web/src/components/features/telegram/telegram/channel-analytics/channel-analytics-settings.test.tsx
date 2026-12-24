import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { testChannel } from "../v2/channel-fixture";
import { ChannelMenuV2 } from "../v2/channel-menu-v2";
import { TelegramChannelAnalyticsScreen } from "./channel-analytics-screen";

const access = vi.hoisted(() => ({ isOwner: false, permissionKeys: [] as string[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/telegram-channels", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access } }) }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/components/features/growth/ad-sales/telegram-channel-ad-sales-section", () => ({ TelegramChannelAdSalesSection: () => null }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "UAH", useFinanceDisplay: () => ({ currency: "UAH" }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }) }));
vi.mock("../channel-settings-modal", () => ({ ChannelSettingsModal: () => <div>settings window</div> }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof api>(), getTelegramChannelAnalytics: vi.fn() }));

const channel = testChannel("7");

beforeEach(() => {
  vi.mocked(api.getTelegramChannelAnalytics).mockResolvedValue({ channel, summary: {} } as never);
  vi.spyOn(api.telegramChannelsApi, "get").mockResolvedValue(channel);
  vi.spyOn(api.telegramChannelsApi, "audience").mockResolvedValue({} as never);
  vi.spyOn(api.telegramChannelsApi, "financialSummary").mockResolvedValue({} as never);
});

function show(design: "v2" | "classic", permissionKeys: string[], page: React.ReactNode) {
  access.permissionKeys = permissionKeys;
  return render(
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {page}
    </QueryClientProvider></I18nProvider></AppearanceProvider>,
  );
}
/** The page of the channel as its address opens it. */
async function openPage(design: "v2" | "classic", permissionKeys: string[]) {
  show(design, permissionKeys, <TelegramChannelAnalyticsScreen id="7" />);
  await screen.findByRole("heading", { name: "Channel 7" });
}
const settings = () => screen.queryByRole("button", { name: "Settings" });

it("has no settings behind «Channel page» of the menu for a member who may not edit channels", async () => {
  const { unmount } = show("v2", ["channels.view"], <ChannelMenuV2 channel={channel} onOpen={vi.fn()} onSync={vi.fn()} onEditAnalysis={vi.fn()} onDeleteAnalysis={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: /Channel 7/ }));
  expect(screen.queryByRole("menuitem", { name: "Channel settings" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Channel page" })).toHaveAttribute("href", "/telegram/channels/7");
  unmount();
  await openPage("v2", ["channels.view"]);
  expect(settings()).toBeNull();
  expect(screen.getByRole("button", { name: "Sync" })).toBeInTheDocument();
});

it.each([["v2", ["channels.view", "channels.editAny"]], ["classic", ["channels.view"]]] as const)("opens the settings from the page: %s design, %j", async (design, keys) => {
  await openPage(design, [...keys]);
  await userEvent.click(settings()!);
  expect(await screen.findByText("settings window")).toBeInTheDocument();
});
