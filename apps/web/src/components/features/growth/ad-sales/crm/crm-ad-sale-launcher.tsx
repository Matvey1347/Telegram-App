"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  accountsApi,
  authApi,
  telegramChannelNetworksApi,
  telegramSystemBotApi,
} from "@/lib/api";
import { accountKeys, authKeys, networkKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import {
  invalidateTelegramAdSalesDerivedQueries,
  invalidateCrmPurchasesForSale,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { isAdSaleCheckoutWorkspace } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useModalAction } from "@/hooks/use-modal-action";
import { AdSalesCheckoutDialogs } from "../ad-sales-checkout-dialogs";
import { useAdSaleCheckoutJob, type SalePayload } from "../use-ad-sale-checkout-job";
import { useAdSalesChannels } from "../use-ad-sales-channels";
import { accountsLoader } from "../deal-expected-account";
import { useUiText } from "@/i18n/ui-text";

export function CrmAdSaleLauncher({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const saleAction = useModalAction(), isV2 = useIsV2();
  const recordSale = useAdSaleCheckoutJob();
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
    mutationFn: async ({ payload, workspaceId }: { payload: SalePayload; workspaceId?: string }) => {
      const { sale, workspaceId: attemptWorkspaceId } = await recordSale(payload, workspaceId);
      if (!isAdSaleCheckoutWorkspace(attemptWorkspaceId)) return { sale };
      void Promise.all([
        invalidateCrmPurchasesForSale(queryClient, sale.id, sale.advertiserId),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() }),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.analytics() }),
        queryClient.invalidateQueries({ queryKey: telegramAdSalesKeys.listRoot() }),
        invalidateTelegramAdSalesDerivedQueries(queryClient, {
          finance: !payload.financeSkipped && !payload.paymentLater,
          recognition: !payload.financeSkipped && !payload.paymentLater,
          availability: sale.placements.length > 0,
          analytics: true,
          channelSummaries: sale.placements.length > 0,
          channelIds: sale.placements.map(placement => placement.telegramChannelId),
          publicationCalendar: sale.placements.length > 0,
        }),
      ]).catch(() => undefined);
      return { sale };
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
      onLoadAccounts={accountsLoader(accountsQuery)}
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
          successMessage: `${payload.advertiserName || tx("Ad sale")}: sale created.`,
          errorMessage: isV2 ? "" : undefined,
          rethrow: true,
        });
        if (result.status !== "success") throw new Error(tx("Could not create the ad sale."));
        return result.value;
      }}
      submitting={saleAction.pending}
    />
  );
}
