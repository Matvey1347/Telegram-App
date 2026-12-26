"use client";

import { useMemo, type ComponentProps } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useModalAction } from "@/hooks/use-modal-action";
import { accountsApi, authApi, currenciesApi, telegramAdSalesApi, telegramChannelNetworksApi, telegramSystemBotApi, type Account, type TelegramChannelNetwork } from "@/lib/api";
import { AD_SALE_CHECKOUT_KEY_USED, AD_SALE_SAVED_WITHOUT_THIS_POST } from "@telegram-system/shared";
import { AdSalePostFailure, clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttemptContext, isAdSaleCheckoutWorkspace, markAdSaleCheckoutUncertain } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { invalidateTelegramAdSaleCheckoutFailure, invalidateTelegramAdSaleReads, invalidateTelegramAdSalesDerivedQueries, reconcileTelegramAdSaleCache, telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { networkKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import { adFormatRequest } from "./ad-format-choice";
import type { AdSaleModal } from "./ad-sale-modal";
import type { AdSaleSeedSlot } from "./ad-sale-seed-slot";
import { useAdSalesChannels } from "./use-ad-sales-channels";
import { useCheckoutRefusal } from "./use-checkout-refusal";

type SalePayload = Parameters<NonNullable<ComponentProps<typeof AdSaleModal>["onSubmit"]>>[0];

/** A sale that was just saved in the workspace still on screen, for what only its page does next. */
export type CreatedAdSale = {
  sale: Awaited<ReturnType<typeof telegramAdSalesApi.checkoutSaleWorkflow>>["sale"];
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
  const { data: accounts = [] } = useQuery({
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
    accounts: accounts as Account[], systemBot,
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
  const queryClient = useQueryClient();
  const saleAction = useModalAction();
  const isV2 = useIsV2();
  const refusal = useCheckoutRefusal();

  async function createSale(payload: SalePayload, workspaceId?: string) {
    const attempt = getAdSaleCheckoutAttemptContext(workspaceId);
    const idempotencyKey = attempt.key;
    const workflow = await telegramAdSalesApi.checkoutSaleWorkflow(
      {
        externalChannelOwner: payload.externalChannelOwner,
        advertiserId: payload.advertiserId,
        createAdvertiser: payload.createAdvertiser,
        advertiserName: payload.advertiserName,
        advertiserTelegram: payload.advertiserTelegram,
        advertiserContact: payload.advertiserContact,
        dealKind: payload.dealKind,
        leadUnitPrice: payload.leadUnitPrice,
        leadCount: payload.leadCount,
        origin: payload.origin,
        settlementCurrency: payload.paymentCurrency,
        assignedMemberId: payload.assignedMemberId,
        financeSkipped: payload.financeSkipped,
        idempotencyKey: payload.financeSkipped ? idempotencyKey : undefined,
        rejectReplay: payload.rejectReplay,
        priceAllocation: payload.priceAllocation,
        placements: payload.placements.map((placement) => ({
          telegramChannelId: placement.channelId,
          ...adFormatRequest(placement.productId, placement.topMinutes),
          inventoryOpportunityKey: placement.inventoryOpportunityKey,
          scheduledAt: placement.scheduledAt,
          timezone: placement.timezone,
          agreedPrice: placement.agreedPrice,
          recommendedPrice: placement.recommendedPrice,
          minimumPrice: placement.minimumPrice,
          expectedViews: placement.expectedViews,
          pricingMode: placement.pricingMode,
          currency: payload.paymentCurrency,
          manualPriceReason: placement.manualPriceReason,
          telegramPostId: placement.telegramPostId,
          managedPostDraft: placement.managedPostDraft,
          postPlan: placement.postPlan,
        })),
        payment: payload.financeSkipped
          ? undefined
          : {
              accountId: payload.accountId!,
              amount: payload.paymentAmount!,
              currency: payload.paymentCurrency,
              paidAt: payload.paymentPaidAt!,
              idempotencyKey,
            },
      },
      () => undefined,
      workspaceId,
    );
    const reserved = workflow.sale;
    try {
      if (workflow.failures.length) {
        const firstFailure = workflow.failures[0];
        throw new AdSalePostFailure(
          `${workflow.summary.successful} successful · ${workflow.summary.failed} failed · ${workflow.summary.skipped} skipped. ${firstFailure.operation}: ${firstFailure.message}. Check the saved sale.`,
          firstFailure.message,
        );
      }
      clearAdSaleCheckoutAttempt(idempotencyKey, attempt.workspaceId);
      if (!isAdSaleCheckoutWorkspace(attempt.workspaceId)) {
        return { sale: reserved, workflowSummary: workflow.summary };
      }
      reconcileTelegramAdSaleCache(queryClient, { type: "create", sale: reserved });
      void invalidateTelegramAdSalesDerivedQueries(queryClient, {
        availability: reserved.placements.length > 0,
        analytics: true,
        finance: !payload.financeSkipped,
        recognition: !payload.financeSkipped,
        managedPosts: reserved.placements.length > 0,
        channelSummaries: reserved.placements.length > 0,
        crmContacts: true,
        publicationCalendar: reserved.placements.length > 0,
        channelIds: reserved.placements.map((placement) => placement.telegramChannelId),
      }).catch(() => undefined);
      onCreated?.({ sale: reserved, payload, seedSlot, workspaceId, attemptWorkspaceId: attempt.workspaceId });
      return { sale: reserved, workflowSummary: workflow.summary };
    } catch (error) {
      if (isAdSaleCheckoutWorkspace(attempt.workspaceId)) void invalidateTelegramAdSaleReads(queryClient, { saleId: reserved.id }).catch(() => undefined);
      throw error;
    }
  }

  async function submitAdSale(payload: SalePayload, workspaceId?: string) {
    const attempt = getAdSaleCheckoutAttemptContext(workspaceId), attemptWorkspaceId = attempt.workspaceId;
    const create = async () => {
      try {
        return await createSale(payload, workspaceId);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (!isV2 && (code === AD_SALE_CHECKOUT_KEY_USED || code === AD_SALE_SAVED_WITHOUT_THIS_POST) && getAdSaleCheckoutAttemptContext(attemptWorkspaceId).key === attempt.key) markAdSaleCheckoutUncertain(attemptWorkspaceId);
        if (isAdSaleCheckoutWorkspace(attemptWorkspaceId)) void invalidateTelegramAdSaleCheckoutFailure(queryClient, payload).catch(() => undefined);
        throw refusal(error);
      }
    };
    const result = await saleAction.run(create, {
      successMessage: (created) =>
        created.workflowSummary.failed > 0
          ? `Ad sale created, ${created.workflowSummary.failed} step(s) failed.`
          : `${payload.advertiserName || "Ad sale"}: sale created.`,
      // The v2 window first asks the server what became of the sale, and then says it.
      errorMessage: isV2 ? "" : undefined,
      rethrow: true,
    });
    if (result.status !== "success") throw new Error("Could not create the ad sale.");
    return result.value;
  }

  return { submitAdSale, submitting: saleAction.pending };
}
