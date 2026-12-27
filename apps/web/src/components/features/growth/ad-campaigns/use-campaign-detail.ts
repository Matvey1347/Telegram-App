"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adCampaignsApi } from "@/lib/api";
import { adCampaignKeys } from "@/lib/query-keys";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useAppToast } from "@/providers/toast-provider";
import { useUiText } from "@/i18n/ui-text";

function errorMessage(error: unknown, fallback: string) {
  const message = (
    error as { response?: { data?: { message?: unknown } } } | null
  )?.response?.data?.message;
  if (Array.isArray(message)) return message.join(", ");
  return typeof message === "string" && message.trim() ? message : fallback;
}

/** Data and actions of one campaign page, shared by both designs. */
export function useCampaignDetail(id: string) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const displayCurrency = useFinanceValuationCurrency();
  const {
    data: campaign,
    isLoading,
    error,
  } = useQuery({
    queryKey: adCampaignKeys.detail(id, displayCurrency),
    queryFn: () => adCampaignsApi.get(id, displayCurrency),
    enabled: Boolean(displayCurrency),
  });
  const { data: retention, isLoading: retentionLoading } = useQuery({
    queryKey: adCampaignKeys.retention(id),
    queryFn: () => adCampaignsApi.retention(id),
  });
  const recalcMutation = useMutation({
    mutationFn: () => adCampaignsApi.recalculateAnalytics(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adCampaignKeys.root });
      pushToast(tx("Campaign analytics recalculated."), "success");
    },
    onError: (err) =>
      pushToast(errorMessage(err, tx("Failed to recalculate campaign.")), "error"),
  });

  return { campaign, displayCurrency, isLoading, error, retention, retentionLoading, recalcMutation };
}
