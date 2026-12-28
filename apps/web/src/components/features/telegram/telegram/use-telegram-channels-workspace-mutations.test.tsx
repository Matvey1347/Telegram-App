import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TelegramChannelNetwork } from "@/lib/api";
import { useTelegramChannelsWorkspaceMutations } from "./use-telegram-channels-workspace-mutations";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }) }));
vi.mock("@/lib/api", async (load) => {
  const api = await load<typeof import("@/lib/api")>();
  return { ...api, telegramChannelNetworksApi: { ...api.telegramChannelNetworksApi, update: vi.fn().mockResolvedValue({}) } };
});

it("drops the figures, sources and charts of a network after its channels are saved", async () => {
  const client = new QueryClient();
  const keys = [
    ["telegram-channel-networks"],
    ["telegram-channel-network", "n1", "UAH"],
    ["telegram-channel-network-traffic-attribution", "n1"],
    ["telegram-channel-network-performance-history", "n1", "30d"],
  ];
  const other = ["telegram-channel-network-traffic-attribution", "n2"];
  for (const key of [...keys, other]) client.setQueryData(key, {});
  const noop = vi.fn();
  const { result } = renderHook(() => useTelegramChannelsWorkspaceMutations({
    setImportOpen: noop, setAnalysisEditor: noop, setDeletingAnalysis: noop, setDeleting: noop, setNetworkFormOpen: noop,
    setEditingNetwork: noop, setDeletingNetwork: noop, setSyncTargetChannel: noop, updateTabs: noop,
  }), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });

  await act(async () => {
    await result.current.updateNetworkMutation.mutateAsync({ network: { id: "n1", isSystem: false, channels: [] } as unknown as TelegramChannelNetwork, payload: { name: "New" } });
  });

  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated, key.join()).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
});
