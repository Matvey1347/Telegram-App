"use client";

import { type ComponentProps } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  accountsApi,
  authApi,
  telegramAdSalesApi,
  telegramChannelNetworksApi,
  telegramSystemBotApi,
} from "@/lib/api";
import { accountKeys, authKeys, networkKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import {
  invalidateTelegramAdSaleCheckoutFailure,
  invalidateTelegramAdSaleReads,
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { AdSalePostFailure, clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttemptContext, isAdSaleCheckoutWorkspace } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useModalAction } from "@/hooks/use-modal-action";
import { adFormatRequest } from "../ad-format-choice";
import { AdSalesCheckoutDialogs } from "../ad-sales-checkout-dialogs";
import { useAdSalesChannels } from "../use-ad-sales-channels";
import { useCheckoutRefusal } from "../use-checkout-refusal";
import type { AdSaleModal } from "../ad-sale-modal";

type SubmitPayload = Parameters<ComponentProps<typeof AdSaleModal>["onSubmit"]>[0];

export function CrmAdSaleLauncher({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const saleAction = useModalAction(), isV2 = useIsV2();
  const refusal = useCheckoutRefusal();
  const { channels } = useAdSalesChannels(open);
  const accountsQuery = useQuery({
    queryKey: accountKeys.accounts(),
    queryFn: accountsApi.list,
    enabled: open,
    staleTime: 60_000,
  });
  const networksQuery = useQuery({
    queryKey: networkKeys.list(),
    queryFn: telegramChannelNetworksApi.list,
    enabled: open,
    staleTime: 24 * 60 * 60_000,
  });
  const meQuery = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const systemBotQuery = useQuery({
    queryKey: telegramSystemBotKeys.connection(),
    queryFn: telegramSystemBotApi.connection,
    enabled: open,
    staleTime: 60_000,
  });
  const checkout = useMutation({
    mutationFn: async ({ payload, workspaceId }: { payload: SubmitPayload; workspaceId?: string }) => {
      const attempt = getAdSaleCheckoutAttemptContext(workspaceId);
      const key = attempt.key;
      try {
        const result = await telegramAdSalesApi.checkoutSaleWorkflow(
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
            idempotencyKey: payload.financeSkipped ? key : undefined,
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
                  idempotencyKey: key,
                },
          },
          () => undefined,
          workspaceId,
        );
        if (result.failures.length) {
          if (isAdSaleCheckoutWorkspace(attempt.workspaceId)) void invalidateTelegramAdSaleReads(queryClient, { saleId: result.sale.id }).catch(() => undefined);
          throw new AdSalePostFailure(result.failures[0].message, result.failures[0].message);
        }
        clearAdSaleCheckoutAttempt(key, attempt.workspaceId);
        if (!isAdSaleCheckoutWorkspace(attempt.workspaceId)) return result;
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() }),
          queryClient.invalidateQueries({ queryKey: telegramCrmKeys.analytics() }),
          queryClient.invalidateQueries({ queryKey: telegramAdSalesKeys.listRoot() }),
          invalidateTelegramAdSalesDerivedQueries(queryClient, {
            finance: !payload.financeSkipped,
            recognition: !payload.financeSkipped,
            availability: result.sale.placements.length > 0,
            analytics: true,
            channelSummaries: result.sale.placements.length > 0,
            channelIds: result.sale.placements.map(placement => placement.telegramChannelId),
            publicationCalendar: result.sale.placements.length > 0,
          }),
        ]).catch(() => undefined);
        return result;
      } catch (error) {
        if (isAdSaleCheckoutWorkspace(attempt.workspaceId)) void invalidateTelegramAdSaleCheckoutFailure(queryClient, payload).catch(() => undefined);
        throw refusal(error);
      }
    },
  });

  return (
    <AdSalesCheckoutDialogs
      adSaleModalOpen={open}
      setAdSaleModalOpen={(next) => {
        if (typeof next === "function" ? next(open) : next) return;
        onClose();
      }}
      accounts={accountsQuery.data ?? []}
      channels={channels}
      networks={networksQuery.data ?? []}
      productsByChannelId={{}}
      settings={{ primaryCurrency: meQuery.data?.workspace.primaryCurrency }}
      workspaceTimezone={meQuery.data?.workspace.timezone || "Europe/Warsaw"}
      adSaleSeedSlot={null}
      systemBotConnected={systemBotQuery.data?.connected}
      systemBotUsername={systemBotQuery.data?.username}
      systemBotWorkspaceId={systemBotQuery.data?.currentWorkspaceId}
      submitAdSale={async (payload, workspaceId) => {
        const result = await saleAction.run(() => checkout.mutateAsync({ payload, workspaceId }), {
          successMessage: `${payload.advertiserName || "Ad sale"}: sale created.`,
          errorMessage: isV2 ? "" : undefined,
          rethrow: true,
        });
        if (result.status !== "success") throw new Error("Could not create the ad sale.");
        return result.value;
      }}
      submitting={saleAction.pending}
    />
  );
}
