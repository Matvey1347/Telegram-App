import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import { TelegramNetworkDetailWorkspace } from "./telegram-network-detail-workspace";

const look = vi.hoisted(() => ({ design: "classic" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: look }) }));
vi.mock("./v2/use-channel-text", () => ({ useChannelText: () => ({ say: (key: string) => key }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({
  default: () => ({ onSubmit }: { onSubmit?: (payload: object) => void }) =>
    onSubmit ? <button onClick={() => onSubmit({ name: "ZZ-net", telegramChannelIds: [] })}>save members</button> : null,
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "USD" }));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), pushToastMessage: vi.fn() }),
}));
vi.mock("@/components/features/telegram/telegram/telegram-network-economics-panel", () => ({
  TelegramNetworkEconomicsPanel: () => null,
}));
vi.mock("@/components/features/telegram/telegram/telegram-network-detail-presentation", () => ({
  decisionText: () => "", formatNumber: () => "", formatPercent: () => "", kpiBadgeClass: () => "",
  NetworkMetricCard: () => null, TelegramNetworkChannelsTable: () => null,
}));

it("drops the network's sources and charts after its channels are saved from its page", async () => {
  const network = { id: "n1", name: "ZZ-net", description: null, isSystem: false, summary: null, channels: [] };
  vi.spyOn(telegramChannelNetworksApi, "get").mockResolvedValue(network as never);
  vi.spyOn(telegramChannelNetworksApi, "update").mockResolvedValue(network as never);
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const keys = [
    ["telegram-channel-network-traffic-attribution", "n1"],
    ["telegram-channel-network-performance-history", "n1", "30d"],
  ];
  for (const key of keys) client.setQueryData(key, {});
  render(<QueryClientProvider client={client}><TelegramNetworkDetailWorkspace id="n1" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.click(await screen.findByRole("button", { name: "save members" }));
  await waitFor(() => {
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated, key.join()).toBe(true);
  });
});

it.each([
  ["v2", "channelsV2.allChannels", "channelsV2.allChannelsAbout"],
  ["classic", "All", "All own channels with analytics or financial activity"],
])("names the system network in %s", async (design, name, about) => {
  look.design = design;
  vi.spyOn(telegramChannelNetworksApi, "get").mockResolvedValue({
    id: "system-all", name: "All", description: "All own channels with analytics or financial activity", isSystem: true, summary: null, channels: [],
  } as never);
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  render(<QueryClientProvider client={new QueryClient()}><TelegramNetworkDetailWorkspace id="system-all" /></QueryClientProvider>);
  expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
  expect(screen.getByText(about)).toBeInTheDocument();
  look.design = "classic";
});
