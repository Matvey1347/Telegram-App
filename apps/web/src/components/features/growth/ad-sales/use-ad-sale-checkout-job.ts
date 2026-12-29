"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AD_SALE_SAVED_WITHOUT_THIS_POST, type TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttemptContext, isAdSaleCheckoutWorkspace } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { invalidateTelegramAdSaleCheckoutFailure } from "@/lib/features/growth/telegram-ad-sales-query";
import { workspaceJobKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";
import { adSaleCheckoutPayment } from "./ad-sale-checkout-payment";
import { adFormatRequest } from "./ad-format-choice";
import type { AdSaleModalProps } from "./ad-sale-modal-types";
import { useCheckoutRefusal } from "./use-checkout-refusal";

export type SalePayload = Parameters<AdSaleModalProps["onSubmit"]>[0];

const checkoutRequest = (payload: SalePayload, key: string) => ({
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
  ...adSaleCheckoutPayment(payload, key),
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
    advertiserLinkId: placement.advertiserLinkId,
    promoId: placement.promoId,
    telegramPostId: placement.telegramPostId,
    managedPostDraft: placement.managedPostDraft,
    postPlan: placement.postPlan,
  })),
});

/** Whether a new post of the window is still not scheduled in its saved deal. */
const lacksPost = (payload: SalePayload, sale: TelegramAdSale) => payload.placements.some((item) => item.managedPostDraft && !sale.placements.some((saved) =>
  saved.telegramChannelId === item.channelId && Date.parse(saved.scheduledAt) === Date.parse(item.scheduledAt) &&
  ["SCHEDULED", "PUBLISHED", "COMPLETED"].includes(saved.status)));

/**
 * Records the sale of the window. The answer comes as soon as the deal and its payment are saved; the server makes
 * and schedules the posts as a job, and the shared job layer tells how it goes, whether or not the window is open.
 */
export function useAdSaleCheckoutJob() {
  const { track, retry } = useWorkspaceJobs();
  const queryClient = useQueryClient();
  const refusal = useCheckoutRefusal();
  const t = useOptionalI18n()?.t;
  return async (payload: SalePayload, workspaceId?: string) => {
    const attempt = getAdSaleCheckoutAttemptContext(workspaceId);
    try {
      const { sale, job, replayed } = await telegramAdSalesApi.checkoutSaleJob(checkoutRequest(payload, attempt.key), workspaceId);
      // A sale without posts has nothing to follow.
      if (job?.progress.total && isAdSaleCheckoutWorkspace(attempt.workspaceId)) {
        // The answer to an earlier press was lost and its job has ended without the posts since: this press asks to finish them.
        const unfinished = replayed && ["PARTIAL", "FAILED", "CANCELLED"].includes(job.status) && lacksPost(payload, sale);
        if (!unfinished) track(job);
        // The code says that another press will not help: the post is added in the deal.
        else if (!job.canRetry) throw Object.assign(new Error("The posts are not scheduled"), { code: AD_SALE_SAVED_WITHOUT_THIS_POST });
        else if (!await retry(job.id).catch(() => null)) throw new Error(t?.("adSale.savedWithoutPost") ?? "The posts are not scheduled");
      }
      clearAdSaleCheckoutAttempt(attempt.key, attempt.workspaceId);
      return { sale, workspaceId: attempt.workspaceId };
    } catch (error) {
      if (isAdSaleCheckoutWorkspace(attempt.workspaceId)) {
        // The sale may be there although its answer was lost, and so may its job.
        void queryClient.invalidateQueries({ queryKey: workspaceJobKeys.active() }).catch(() => undefined);
        void invalidateTelegramAdSaleCheckoutFailure(queryClient, payload).catch(() => undefined);
      }
      throw refusal(error);
    }
  };
}
