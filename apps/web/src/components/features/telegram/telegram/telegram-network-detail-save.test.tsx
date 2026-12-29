import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import { TelegramNetworkDetailWorkspace } from "./telegram-network-detail-workspace";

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
