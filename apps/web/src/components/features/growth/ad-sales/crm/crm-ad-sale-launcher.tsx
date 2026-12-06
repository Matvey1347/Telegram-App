"use client";

import type { ComponentProps } from "react";
import type { TelegramAdSaleCheckoutRequest } from "@telegram-system/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  accountsApi,
  authApi,
  telegramAdSalesApi,
  telegramChannelNetworksApi,
  telegramSystemBotApi,
} from "@/lib/api";
import { accountKeys, authKeys, networkKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import type { ApiRequestScope } from "@/lib/http/api-client";
import {
  invalidateTelegramAdSaleCheckoutFailure,
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useAppToast } from "@/providers/toast-provider";
import { AdSalesCheckoutDialogs } from "../ad-sales-checkout-dialogs";
import { useAdSalesChannels } from "../use-ad-sales-channels";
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
  const { startOperation } = useAppToast();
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
    mutationFn: async ({ payload, request, scope }: { payload: SubmitPayload; request: TelegramAdSaleCheckoutRequest; scope: ApiRequestScope }) => {
      const operation = startOperation({
        id: `crm-ad-sale-create:${Date.now()}`,
        title: "Creating ad sale",
        message: "Saving the sale and reserving its placements…",
        current: 0,
        total: 1,
      });
      try {
        const sale = await telegramAdSalesApi.checkoutSale(request, true, scope);
        operation.succeed({ message: "Ad sale created." });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() }),
          queryClient.invalidateQueries({ queryKey: telegramCrmKeys.analytics() }),
          queryClient.invalidateQueries({ queryKey: telegramAdSalesKeys.listRoot() }),
          invalidateTelegramAdSalesDerivedQueries(queryClient, {
            finance: !payload.financeSkipped,
            recognition: !payload.financeSkipped,
            availability: sale.placements.length > 0,
            analytics: true,
            channelSummaries: sale.placements.length > 0,
            channelIds: sale.placements.map(placement => placement.telegramChannelId),
            publicationCalendar: sale.placements.length > 0,
          }),
        ]);
        return { sale };
      } catch (error) {
        await invalidateTelegramAdSaleCheckoutFailure(queryClient, payload).catch(() => undefined);
        operation.fail({
          message: error instanceof Error ? error.message : "Could not create the ad sale.",
        });
        throw error;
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
      submitAdSale={(payload, request, scope) => checkout.mutateAsync({ payload, request, scope })}
    />
  );
}
