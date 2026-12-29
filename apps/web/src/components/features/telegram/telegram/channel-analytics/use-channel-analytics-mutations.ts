"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_CHANNEL_SYNC_SELECTION } from "@/components/features/telegram/telegram/channel-sync-scope-modal";
import {
  syncTelegramChannelNowWithProgress,
  telegramChannelsApi,
  type TelegramChannelSyncNowPayload,
  type TelegramChannelSyncSelection,
} from "@/lib/api";
import { scheduleProgressDismiss, syncProgressToToast } from "@/lib/progress";
import {
  invalidateTelegramChannelQueries,
  invalidateTelegramPostMetricReads,
} from "@/lib/features/telegram/telegram-query-invalidation";
import { useAppToast } from "@/providers/toast-provider";
import { channelSyncSentences } from "../channel-sync-summary";
import type { useChannelAnalyticsQueries } from "./use-channel-analytics-queries";
import { useUiText, type UiText } from "@/i18n/ui-text";

export function summarizeSync(result: any, tx: UiText) {
  const status = result?.status || "success";
  const steps = Array.isArray(result?.steps) ? result.steps : [];
  const managed = Array.isArray(result?.managedPostsSync?.posts)
    ? result.managedPostsSync.posts.length
    : 0;
  const failedSteps = steps.filter((step: any) => step?.status === "failed").length;
  const skippedSteps = steps.filter((step: any) => step?.status === "skipped").length;
  const { info, links, missingLinks, posts, analytics } = channelSyncSentences(result, tx);
  const statusText =
    status === "partial"
      ? tx("Sync completed partially.")
      : status === "failed"
        ? tx("Sync failed.")
        : tx("Sync completed.");
  const managedPosts = managed
    ? tx("Managed posts: refreshed {count}.", { count: managed })
    : tx("Managed posts: no changes returned.");
  const notes = [
    missingLinks,
    failedSteps ? tx("Failed steps: {count}.", { count: failedSteps }) : null,
    skippedSteps ? tx("Skipped steps: {count}.", { count: skippedSteps }) : null,
  ]
    .filter(Boolean)
    .join(" ");
  return [statusText, info, links, posts, analytics, managedPosts, notes].filter(Boolean).join("\n");
}

function countSelectedSyncSections(selection: TelegramChannelSyncSelection) {
  return Object.values(selection).filter(Boolean).length;
}

type MutationQueries = Pick<
  ReturnType<typeof useChannelAnalyticsQueries>,
  "channel" | "setSyncScopeOpen" | "setLastSyncResult"
>;
export function useChannelAnalyticsMutations(
  id: string,
  queries: MutationQueries,
) {
  const tx = useUiText();
  const { channel, setSyncScopeOpen, setLastSyncResult } = queries;
  const queryClient = useQueryClient();
  const { pushToast, setProgress, clearProgress } = useAppToast();

  const syncMutation = useMutation({
    mutationFn: async (payload: TelegramChannelSyncNowPayload) => {
      const progressId = `telegram-channel-sync:${id}`;
      const progressTitle = channel?.title ? tx("Sync {title}", { title: channel.title }) : tx("Channel sync");
      const syncSelection: TelegramChannelSyncSelection = {
        syncIncludePublicInfo:
          payload.syncIncludePublicInfo ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludePublicInfo,
        syncIncludeInviteLinks:
          payload.syncIncludeInviteLinks ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeInviteLinks,
        syncIncludeHistoricalPosts:
          payload.syncIncludeHistoricalPosts ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeHistoricalPosts,
        syncIncludePostMetrics:
          payload.syncIncludePostMetrics ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludePostMetrics,
        syncIncludeOlderPosts:
          payload.syncIncludeOlderPosts ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeOlderPosts,
        syncIncludeChannelStats:
          payload.syncIncludeChannelStats ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeChannelStats,
        syncIncludeManagedPosts:
          payload.syncIncludeManagedPosts ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeManagedPosts,
        syncIncludeAudienceSnapshot:
          payload.syncIncludeAudienceSnapshot ??
          DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeAudienceSnapshot,
      };
      const totalSelectedSteps = Math.max(
        1,
        countSelectedSyncSections(syncSelection),
      );
      setProgress({
        id: progressId,
        title: progressTitle,
        current: 0,
        total: totalSelectedSteps,
        message: tx("Starting sync…"),
        iconUrl: channel?.photoUrl || undefined,
      });
      try {
        const result = await syncTelegramChannelNowWithProgress(
          id,
          (item, current, total) => {
            setProgress(
              syncProgressToToast({
                id: progressId,
                title: progressTitle,
                item,
                current,
                total,
                iconUrl: channel?.photoUrl || undefined,
              }),
            );
          },
          payload,
        );
        const partial = result?.status === "partial";
        const failed = result?.status === "failed";
        setProgress({
          id: progressId,
          title: progressTitle,
          current: totalSelectedSteps,
          total: totalSelectedSteps,
          message: failed
            ? tx("Channel sync failed")
            : partial
              ? tx("Channel sync completed partially")
              : tx("Channel sync completed"),
          completed: !failed,
          successCount: failed ? 0 : partial ? 0 : 1,
          failedCount: failed ? 1 : 0,
          skippedCount: partial ? 1 : 0,
          iconUrl: channel?.photoUrl || undefined,
        });
        scheduleProgressDismiss(clearProgress, progressId);
        return result;
      } catch (error) {
        clearProgress(progressId);
        throw error;
      }
    },
    onSettled: () =>
      invalidateTelegramChannelQueries(queryClient, id, {
        sourceAccessChanged: true,
      }),
    onSuccess: (result) => {
      setSyncScopeOpen(false);
      setLastSyncResult(result);
      pushToast(
        summarizeSync(result, tx),
        result?.status === "partial" ? "info" : "success",
        8000,
      );
    },
    onError: (error: any) =>
      pushToast(error?.response?.data?.message || tx("Sync failed."), "error"),
  });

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
