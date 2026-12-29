"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { telegramChannelsApi, type TelegramChannelSyncNowPayload } from "@/lib/api";
import { invalidateTelegramPostMetricReads } from "@/lib/features/telegram/telegram-query-invalidation";
import { useAppToast } from "@/providers/toast-provider";
import { useChannelSyncJob } from "../use-channel-sync-job";
import type { useChannelAnalyticsQueries } from "./use-channel-analytics-queries";
import { useUiText } from "@/i18n/ui-text";

type MutationQueries = Pick<
  ReturnType<typeof useChannelAnalyticsQueries>,
  "setSyncScopeOpen" | "setLastSyncResult"
>;
export function useChannelAnalyticsMutations(
  id: string,
  queries: MutationQueries,
) {
  const tx = useUiText();
  const { setSyncScopeOpen, setLastSyncResult } = queries;
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();

  const sync = useChannelSyncJob({
    onAdmitted: () => setSyncScopeOpen(false),
    onOutcome: setLastSyncResult,
  });
  const syncMutation = {
    isPending: sync.isPending,
    mutate: (payload: TelegramChannelSyncNowPayload) =>
      sync.mutate({ channelId: id, payload }),
  };

  const manualMetricsMutation = useMutation({
    mutationFn: ({
      postId,
      payload,
    }: {
      postId: string;
      payload: {
        manualOwnViews?: number;
        manualOwnReactions?: number;
        excludeFromAnalytics?: boolean;
      };
    }) => telegramChannelsApi.updatePostManualMetrics(id, postId, payload),
    onSuccess: () => {
      void invalidateTelegramPostMetricReads(queryClient, id);
      pushToast(tx("Post correction saved."), "success");
    },
    onError: (error: any) =>
      pushToast(
        error?.response?.data?.message || tx("Failed to save post correction."),
        "error",
      ),
  });

  return { syncMutation, manualMetricsMutation };
}
