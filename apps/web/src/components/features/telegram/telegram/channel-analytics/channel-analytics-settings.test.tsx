import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { testChannel } from "../v2/channel-fixture";
import { ChannelMenuV2 } from "../v2/channel-menu-v2";
import { TelegramChannelAnalyticsScreen } from "./channel-analytics-screen";

const access = vi.hoisted(() => ({ isOwner: false, permissionKeys: [] as string[] }));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/telegram-channels", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access } }) }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/components/features/growth/ad-sales/telegram-channel-ad-sales-section", () => ({ TelegramChannelAdSalesSection: () => null }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "UAH", useFinanceDisplay: () => ({ currency: "UAH" }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }) }));
vi.mock("../channel-settings-modal", () => ({ ChannelSettingsModal: function Settings({ channel }: { channel: { id: string } }) {
  const [opened] = useState(channel.id);
  return <div>settings window of {opened}</div>;
} }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof api>(), getTelegramChannelAnalytics: vi.fn() }));

const channel = testChannel("7");

beforeEach(() => {
  vi.mocked(api.getTelegramChannelAnalytics).mockImplementation(async (id) => ({ channel: testChannel(id), summary: {} }) as never);
  vi.spyOn(api.telegramChannelsApi, "get").mockImplementation(async (id) => testChannel(id));
  vi.spyOn(api.telegramChannelsApi, "audience").mockResolvedValue({} as never);
  vi.spyOn(api.telegramChannelsApi, "financialSummary").mockResolvedValue({} as never);
});

function show(design: "v2" | "classic", permissionKeys: string[], page: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (content: React.ReactNode) => (
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en"><QueryClientProvider client={client}>
      {content}
    </QueryClientProvider></I18nProvider></AppearanceProvider>
  );
  access.permissionKeys = permissionKeys;
  const { rerender, unmount } = render(tree(page));
  return { unmount, change: (keys: string[], next: React.ReactNode) => { access.permissionKeys = keys; rerender(tree(next)); } };
}
/** The page of the channel as its address opens it. */
async function openPage(design: "v2" | "classic", permissionKeys: string[]) {
  const { change } = show(design, permissionKeys, <TelegramChannelAnalyticsScreen id="7" />);
  await screen.findByRole("heading", { name: "Channel 7" });
  return change;
}
/** The new design keeps the settings in the menu of the page, the classic one has a button. */
async function findSettings(design: "v2" | "classic") {
  if (design === "classic") return screen.queryByRole("button", { name: "Settings" });
  await userEvent.click(screen.getByRole("button", { name: "Channel actions" }));
  await screen.findByRole("menuitem", { name: /^(Last sync|Sync status)/ });
  return screen.queryByRole("menuitem", { name: "Settings" });
}

it("has no settings in the card menu or on the channel page for a member who may not edit channels", async () => {
  const { unmount } = show("v2", ["channels.view"], <ChannelMenuV2 channel={channel} onOpen={vi.fn()} onSync={vi.fn()} onEditAnalysis={vi.fn()} onDeleteAnalysis={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: /Channel 7/ }));
  expect(screen.queryByRole("menuitem", { name: "Channel settings" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Statistics" })).toBeInTheDocument();
  unmount();
  await openPage("v2", ["channels.view"]);
  expect(await findSettings("v2")).toBeNull();
  expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
});

it.each([["v2", ["channels.view", "channels.editAny"]], ["classic", ["channels.view", "channels.editAny"]]] as const)("opens the settings from the page: %s design, %j", async (design, keys) => {
  await openPage(design, [...keys]);
  await userEvent.click((await findSettings(design))!);
  expect(await screen.findByText("settings window of 7")).toBeInTheDocument();
});

it("has no settings or sync on the classic channel page for a member who may not edit channels", async () => {
  await openPage("classic", ["channels.view"]);
  expect(await findSettings("classic")).toBeNull();
  expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
});

it("closes the open settings when the right to edit is taken away, and does not bring them back with it", async () => {
  const change = await openPage("v2", ["channels.view", "channels.editAny"]);
  await userEvent.click((await findSettings("v2"))!);
  await screen.findByText(/settings window/);
  for (const keys of [["channels.view"], ["channels.view", "channels.editAny"]]) {
    change(keys, <TelegramChannelAnalyticsScreen id="7" />);
    expect(screen.queryByText(/settings window/)).toBeNull();
  }
});

it("does not carry the changes of one channel over to another", async () => {
  const change = await openPage("v2", ["channels.view", "channels.editAny"]);
  const visit = async (id: string) => {
    change(["channels.view", "channels.editAny"], <TelegramChannelAnalyticsScreen id={id} />);
    await screen.findByRole("heading", { name: `Channel ${id}` });
  };
  // Both channels are loaded already, so the page does not go through its empty state.
  await visit("8");
  await userEvent.click((await findSettings("v2"))!);
  await screen.findByText("settings window of 8");
  await visit("7");
  expect(screen.queryByText("settings window of 8")).toBeNull();
});
