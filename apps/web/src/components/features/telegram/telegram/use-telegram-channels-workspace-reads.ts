"use client";

import { useQuery } from "@tanstack/react-query";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import {
  currenciesApi,
  telegramChannelNetworksApi,
  telegramChannelsApi,
  type TelegramChannelNetwork,
} from "@/lib/api";
import { networkKeys, telegramChannelKeys } from "@/lib/query-keys";
import {
  type TelegramChannelLifecycleFilter as ChannelLifecycleTab,
  type TelegramChannelsTab as TelegramTab,
} from "@/components/features/telegram/telegram/telegram-channels-route-state";

const CHANNEL_CARD_READ_MODEL_VERSION = "content-horizon-v2";

export function useTelegramChannelsWorkspaceReads({
  tab,
  lifecycleTab,
  networkFormOpen,
  editingNetwork,
  networkOpen = false,
  messageTemplatesOpen,
  exportOpen,
}: {
  tab: TelegramTab;
  lifecycleTab: ChannelLifecycleTab;
  networkFormOpen: boolean;
  editingNetwork: TelegramChannelNetwork | null;
  /** A v2 network window lists its channels with their figures. */
  networkOpen?: boolean;
  messageTemplatesOpen: boolean;
  exportOpen: boolean;
}) {
  const displayCurrency = useFinanceValuationCurrency();
  // The archive filter belongs to the Channels tab. Networks work with active channels.
  const lifecycle = tab === "channels" ? lifecycleTab : "active";
  const channelCurrency = tab === "channels" || networkOpen ? displayCurrency : undefined;
  const networkCurrency = tab === "networks" ? displayCurrency : undefined;
  const {
    data: channelsResponse,
    isLoading: channelsLoading,
    error: channelsError,
  } = useQuery({
    queryKey: [
      ...telegramChannelKeys.lifecycleList(
        lifecycle,
        true,
        channelCurrency,
      ),
      CHANNEL_CARD_READ_MODEL_VERSION,
    ],
    queryFn: () =>
      telegramChannelsApi.listWithCounts(lifecycle, true, true, channelCurrency),
    // Keep rendering persisted cards while the active list is refreshed.
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    enabled:
      tab === "channels" ||
      networkFormOpen ||
      Boolean(editingNetwork) ||
      networkOpen ||
      messageTemplatesOpen,
  });
  // Older hot caches can contain the legacy array shape under this key.
  // Keep this page render-safe while React Query replaces it with the read model.
  const channels = Array.isArray(channelsResponse)
    ? channelsResponse
    : channelsResponse?.items;
  const channelCounts = Array.isArray(channelsResponse)
    ? undefined
    : channelsResponse?.counts;
  const {
    data: networks = [],
    isLoading: networksLoading,
    error: networksError,
  } = useQuery({
    queryKey: networkKeys.list(networkCurrency),
    queryFn: () => networkCurrency ? telegramChannelNetworksApi.listForDisplay(networkCurrency) : telegramChannelNetworksApi.list(),
    enabled: tab === "networks" || messageTemplatesOpen || exportOpen,
    // Network cards aggregate channel finance and traffic. Refresh on the
    // daily boundary or when a relevant mutation invalidates this key.
    staleTime: 24 * 60 * 60_000,
  });
  // Exactly the channels the API accepts into a network: own, active, not archived.
  const { data: networkCandidates } = useQuery({
    queryKey: telegramChannelKeys.select({ owned: true }),
    queryFn: () => telegramChannelsApi.select({ owned: true }),
    enabled: networkOpen,
  });
  const { data: currencySettings } = useQuery({
    queryKey: ["currency-settings"],
    queryFn: currenciesApi.getSettings,
    enabled: tab === "networks",
  });
  const { data: rates } = useQuery({
    queryKey: ["currency-rates-latest"],
    queryFn: currenciesApi.listLatestRates,
    enabled: tab === "networks",
  });
  return {
    channels,
    channelCounts,
    channelsLoading,
    channelsError,
    networks,
    networksLoading,
    networksError,
    networkCandidates,
    currencySettings,
    rates,
  };
}
