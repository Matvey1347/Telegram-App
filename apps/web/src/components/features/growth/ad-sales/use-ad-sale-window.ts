"use client";

import { useMemo } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { useUiText } from "@/i18n/ui-text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useModalAction } from "@/hooks/use-modal-action";
import { accountsApi, authApi, currenciesApi, telegramAdSalesApi, telegramChannelNetworksApi, telegramSystemBotApi, type Account, type TelegramChannelNetwork } from "@/lib/api";
import { isAdSaleCheckoutWorkspace } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { invalidateTelegramAdSalesDerivedQueries, reconcileTelegramAdSaleCache, telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { networkKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import { accountsLoader } from "./deal-expected-account";
import type { AdSaleSeedSlot } from "./ad-sale-seed-slot";
import { useAdSaleCheckoutJob, type SalePayload } from "./use-ad-sale-checkout-job";
import { useAdSalesChannels } from "./use-ad-sales-channels";

/** A sale that was just saved in the workspace still on screen, for what only its page does next. */
export type CreatedAdSale = {
  sale: TelegramAdSale;
  payload: SalePayload;
  seedSlot: AdSaleSeedSlot | null;
  /** Set when the window was started in another workspace than the selected one. */
  workspaceId?: string;
  attemptWorkspaceId: string;
};

/**
 * What the "new sale" window reads, for the sales page and for the window opened over any
 * other page. Nothing but the currency settings is requested until the window is `open`;
 * `page` names what the sales page itself shows without the window.
 */
export function useAdSaleWindowData(open: boolean, page: { channels?: boolean; networks?: boolean; timezone?: boolean; details?: boolean } = {}) {
  const { data: settings } = useQuery({ queryKey: ["currency-settings"], queryFn: currenciesApi.getSettings });
  const { data: me } = useQuery({
    queryKey: ["auth", "me"],
    queryFn: authApi.me,
    staleTime: 5 * 60 * 1000,
    enabled: open || Boolean(page.timezone),
  });
  const { query: channelsQuery, channels, saleableChannels } = useAdSalesChannels(open || Boolean(page.channels));
  const networksQuery = useQuery({
    queryKey: networkKeys.list(),
    queryFn: telegramChannelNetworksApi.list,
    enabled: open || Boolean(page.networks),
  });
  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: accountsApi.list,
    enabled: open || Boolean(page.details),
    staleTime: 60 * 1000,
  });
  const { data: systemBot } = useQuery({
    queryKey: telegramSystemBotKeys.connection(),
    queryFn: telegramSystemBotApi.connection,
    enabled: open || Boolean(page.details),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: "always",
  });
  const saleableChannelIds = useMemo(() => saleableChannels.map((channel) => channel.id), [saleableChannels]);
  const saleableNetworks = useMemo(() => {
    const saleable = new Set(saleableChannelIds);
    return (networksQuery.data ?? [])
      .map((network) => ({ ...network, channels: network.channels.filter((channel) => saleable.has(channel.id)) }))
      .filter((network) => network.channels.length > 0) as TelegramChannelNetwork[];
  }, [networksQuery.data, saleableChannelIds]);
  return {
    settings, me, workspaceTimezone: me?.workspace.timezone || "Europe/Warsaw",
    channelsQuery, channels, saleableChannels, saleableChannelIds,
    networksQuery, saleableNetworks,
    accounts: (accountsQuery.data ?? []) as Account[], loadAccounts: accountsLoader(accountsQuery), systemBot,
  };
}

/** Ad formats and prices of the channels the window may sell. */
export function useAdSaleProducts(channelIds: string[], enabled: boolean) {
  const { data } = useQuery({
    queryKey: telegramAdSalesKeys.productsByChannels(channelIds),
    queryFn: () => telegramAdSalesApi.listProductsByChannels(channelIds),
    enabled: enabled && channelIds.length > 0,
    staleTime: 60 * 1000,
  });
  return data ?? {};
}

/** Saves the sale of the window and refreshes every list that shows it, on whichever page the window is open. */
export function useAdSaleCheckout(seedSlot: AdSaleSeedSlot | null, onCreated?: (created: CreatedAdSale) => void) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const saleAction = useModalAction();
  const isV2 = useIsV2();
  const checkout = useAdSaleCheckoutJob();

  async function createSale(payload: SalePayload, workspaceId?: string) {
    const { sale, workspaceId: attemptWorkspaceId } = await checkout(payload, workspaceId);
    if (!isAdSaleCheckoutWorkspace(attemptWorkspaceId)) return { sale };
    reconcileTelegramAdSaleCache(queryClient, { type: "create", sale });
    void invalidateTelegramAdSalesDerivedQueries(queryClient, {
      availability: sale.placements.length > 0,
      analytics: true,
      finance: !payload.financeSkipped && !payload.paymentLater,
      recognition: !payload.financeSkipped && !payload.paymentLater,
      managedPosts: sale.placements.length > 0,
      channelSummaries: sale.placements.length > 0,
      crmContacts: true,
      publicationCalendar: sale.placements.length > 0,
      channelIds: sale.placements.map((placement) => placement.telegramChannelId),
    }).catch(() => undefined);
    onCreated?.({ sale, payload, seedSlot, workspaceId, attemptWorkspaceId });
    return { sale };
  }

  async function submitAdSale(payload: SalePayload, workspaceId?: string) {
    const result = await saleAction.run(() => createSale(payload, workspaceId), {
      successMessage: tx("{name}: sale created.", { name: payload.advertiserName || tx("Ad sale") }),
      // The v2 window first asks the server what became of the sale, and then says it.
      errorMessage: isV2 ? "" : undefined,
      rethrow: true,
    });
    if (result.status !== "success") throw new Error(tx("Could not create the ad sale."));
    return result.value;
  }

  return { submitAdSale, submitting: saleAction.pending };
}
