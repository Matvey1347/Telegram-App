"use client";

import { useQuery } from "@tanstack/react-query";
import { type AdCampaignSort } from "@/components/features/growth/ad-campaigns/ad-campaign-sort-menu";
import {
  adCampaignsApi,
  adHypothesesApi,
  promosApi,
  telegramChannelNetworksApi,
  telegramChannelsApi,
  workspacesApi,
  type AdCampaign,
} from "@/lib/api";
import { currenciesApi } from "@/lib/api";
import { adCampaignKeys, adHypothesisKeys, networkKeys, telegramChannelKeys } from "@/lib/query-keys";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { type AdCampaignsViewMode } from "@/components/features/growth/ad-campaigns/ad-campaign-route-state";
import { usePagination } from "@/hooks/use-pagination";
import { promoLibraryFilter, promoLibraryGrouping, type PromoLibraryTab } from "./promo-library-tabs";
import { listAllPromos } from "./all-promos";

const CAMPAIGN_READ_MODEL_VERSION = "campaign-metrics-v6";

export function useAdsWorkspaceReads({
  viewMode,
  createOpen,
  editing,
  hypothesisFormOpen,
  campaignsPagination,
  hypothesesPagination,
  promosPagination,
  deferredSearch,
  channelScopeFilter,
  promoTab,
  promoAdvertiserId,
  promoLeadType,
  dateFrom,
  dateTo,
  sort,
}: {
  viewMode: AdCampaignsViewMode;
  createOpen: boolean;
  editing: AdCampaign | null;
  hypothesisFormOpen: boolean;
  campaignsPagination: Pick<
    ReturnType<typeof usePagination>,
    "page" | "pageSize"
  >;
  hypothesesPagination: Pick<
    ReturnType<typeof usePagination>,
    "page" | "pageSize"
  >;
  promosPagination: Pick<ReturnType<typeof usePagination>, "page" | "pageSize">;
  deferredSearch: string;
  channelScopeFilter: string;
  promoTab: PromoLibraryTab;
  promoAdvertiserId?: string;
  promoLeadType?: string;
  dateFrom: string;
  dateTo: string;
  sort: AdCampaignSort;
}) {
  const financialViewVisible =
    viewMode !== "promos" ||
    createOpen ||
    Boolean(editing) ||
    hypothesisFormOpen;
  const { data: workspace } = useQuery({
    queryKey: ["workspace-selected"],
    queryFn: workspacesApi.selected,
    enabled: financialViewVisible,
  });
  const { data: currencySettings } = useQuery({
    queryKey: ["currency-settings"],
    queryFn: currenciesApi.getSettings,
    enabled: financialViewVisible,
  });
  const { data: rates } = useQuery({
    queryKey: ["currency-rates-latest"],
    queryFn: currenciesApi.listLatestRates,
    enabled: financialViewVisible,
  });
  const moneySettings = currencySettings ?? {
    primaryCurrency: workspace?.primaryCurrency || "",
    secondaryCurrency: workspace?.secondaryCurrency || "",
    tertiaryCurrency: "",
    currencyDisplayMode: workspace?.currencyDisplayMode || "code",
  };
  const { data: channels } = useQuery({
    queryKey: telegramChannelKeys.select(),
    queryFn: () => telegramChannelsApi.select(),
  });
  const { data: channelNetworks } = useQuery({
    queryKey: networkKeys.list(),
    queryFn: telegramChannelNetworksApi.list,
  });
  const displayCurrency = useFinanceValuationCurrency();
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: adCampaignKeys.page({
      viewMode,
      page: campaignsPagination.page,
      pageSize: campaignsPagination.pageSize,
      search: deferredSearch,
      channelScopeFilter,
      dateFrom,
      dateTo,
      sort,
      displayCurrency,
      readModelVersion: CAMPAIGN_READ_MODEL_VERSION,
    }),
    queryFn: () =>
      adCampaignsApi.listPage({
        page: campaignsPagination.page,
        pageSize: campaignsPagination.pageSize,
        search: deferredSearch || undefined,
        telegramChannelIds: channelScopeFilter || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        sort,
        displayCurrency,
      }),
    enabled: viewMode === "campaigns",
  });
  const {
    data: hypothesesPage,
    isLoading: hypothesesLoading,
    error: hypothesesError,
  } = useQuery({
    queryKey: adHypothesisKeys.list(
      {
        viewMode,
        page: hypothesesPagination.page,
        pageSize: hypothesesPagination.pageSize,
        search: deferredSearch,
        channelScopeFilter,
      },
      displayCurrency,
    ),
    queryFn: () =>
      adHypothesesApi.listPage({
        page: hypothesesPagination.page,
        pageSize: hypothesesPagination.pageSize,
        search: deferredSearch || undefined,
        telegramChannelIds: channelScopeFilter || undefined,
        displayCurrency,
      }),
    enabled: viewMode === "hypotheses",
    placeholderData: (previous, query) =>
      query?.queryKey.at(-1) === displayCurrency ? previous : undefined,
  });
  const {
    data: promosPage,
    isLoading: promosLoading,
    isFetching: promosFetching,
    error: promosError,
  } = useQuery({
    queryKey: [
      "promos",
      "list",
      {
        viewMode,
        page: promosPagination.page,
        pageSize: promosPagination.pageSize,
        search: deferredSearch,
        channelScopeFilter,
        promoTab,
        promoAdvertiserId,
        promoLeadType,
      },
    ],
    queryFn: async () => {
      const filters = {
        search: deferredSearch || undefined,
        telegramChannelIds: channelScopeFilter || undefined,
        ...promoLibraryFilter(promoTab),
        advertiserId: promoAdvertiserId,
        leadType: promoLeadType,
      };
      // Groups show how many promos they have, so they need the whole list and no pages.
      if (promoLibraryGrouping(promoTab))
        return { items: await listAllPromos(filters), pagination: undefined };
      return promosApi.listPage({ page: promosPagination.page, pageSize: promosPagination.pageSize, ...filters });
    },
    enabled: viewMode === "promos",
  });

  const hypotheses = hypothesesPage?.items ?? [];
  const promos = promosPage?.items ?? [];

  return {
    workspace,
    moneySettings,
    rates,
    channels,
    channelNetworks,
    data,
    isLoading,
    isFetching,
    error,
    hypothesesPage,
    hypothesesLoading,
    hypothesesError,
    promosPage,
    promosLoading,
    promosFetching,
    promosError,
    hypotheses,
    promos,
  };
}
