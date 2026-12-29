"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTelegramChannelLifecycleMutations } from "@/components/features/telegram/telegram/use-telegram-channel-lifecycle-mutations";
import {
  syncTelegramChannelNowWithProgress,
  telegramChannelNetworksApi,
  telegramChannelsApi,
  type ImportedTelegramSource,
  type TelegramChannel,
  type TelegramChannelAdAnalysisPayload,
  type TelegramChannelNetwork,
  type TelegramChannelSyncNowPayload,
  type UpdateTelegramChannelNetworkPayload,
} from "@/lib/api";
import { scheduleProgressDismiss, syncProgressToToast } from "@/lib/progress";
import { useAppToast } from "@/providers/toast-provider";
import { networkKeys, telegramChannelKeys } from "@/lib/query-keys";
import {
  invalidateTelegramNetworkReads,
  prependTelegramChannelToCaches,
  removeTelegramChannelFromCaches,
} from "@/lib/features/telegram/telegram-channel-cache";
import { invalidateTelegramChannelQueries } from "@/lib/features/telegram/telegram-query-invalidation";
import {
  type TelegramChannelsTab as TelegramTab,
} from "@/components/features/telegram/telegram/telegram-channels-route-state";
import { reconcileNetworkUpdate } from "./network-membership";
import {
  requestErrorMessage,
  isPersonSource,
  summarizeSync,
} from "./telegram-channels-workspace-utils";
import { useUiText } from "@/i18n/ui-text";

export function useTelegramChannelsWorkspaceMutations({
  setImportOpen,
  setAnalysisEditor,
  setDeletingAnalysis,
  setDeleting,
  setNetworkFormOpen,
  setEditingNetwork,
  setDeletingNetwork,
  setSyncTargetChannel,
  updateTabs,
}: {
  setImportOpen: (value: boolean) => void;
  setAnalysisEditor: (value: null) => void;
  setDeletingAnalysis: (value: null) => void;
  setDeleting: (value: null) => void;
  setNetworkFormOpen: (value: boolean) => void;
  setEditingNetwork: (value: null) => void;
  setDeletingNetwork: (value: null) => void;
  setSyncTargetChannel: (value: null) => void;
  updateTabs: (next: {
    tab?: TelegramTab;
  }) => void;
}) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const { pushToast, setProgress, clearProgress } = useAppToast();
  const importMutation = useMutation({
    mutationFn: async ({
      input,
      mode,
    }: {
      input: string;
      mode: "import" | "refresh";
    }) => {
      // Import runs from a modal: the modal body loader and one result alert
      // replace the progress toast. Refresh is a background row action.
      if (mode === "import") {
        return telegramChannelsApi.import({ input });
      }
      const progressId = `telegram-channel-${mode}:${Date.now()}`;
      const progressTitle =
        mode === "refresh" ? tx("Refresh channel") : tx("Import channel");
      const activeMessage =
        mode === "refresh" ? tx("Refreshing channel…") : tx("Importing channel…");
      const completedMessage =
        mode === "refresh"
          ? tx("Channel refresh completed")
          : tx("Channel import completed");
      setProgress({
        id: progressId,
        title: progressTitle,
        current: 0,
        total: 5,
        message: mode === "refresh" ? tx("Starting refresh…") : tx("Starting import…"),
      });
      try {
        const source = await telegramChannelsApi.importWithProgress(
          { input },
          (item: { message?: string }, current, total) => {
            setProgress({
              id: progressId,
              title: progressTitle,
              current,
              total,
              message: item.message || activeMessage,
            });
          },
        );
        setProgress({
          id: progressId,
          title: progressTitle,
          current: 5,
          total: 5,
          message: completedMessage,
          completed: true,
          successCount: 1,
          failedCount: 0,
          skippedCount: 0,
        });
        scheduleProgressDismiss(clearProgress, progressId);
        return source;
      } catch (error) {
        clearProgress(progressId);
        throw error;
      }
    },
    onSuccess: (source: ImportedTelegramSource, variables) => {
      if (!isPersonSource(source)) {
        prependTelegramChannelToCaches(queryClient, source);
      }
      if (variables.mode === "import") pushToast(tx("Channel imported."), "success");
      setImportOpen(false);
      updateTabs({ tab: "channels" });
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to import source.")),
        "error",
      ),
  });
  const saveAnalysisMutation = useMutation({
    mutationFn: ({
      channelId,
      analysisId,
      payload,
    }: {
      channelId: string;
      analysisId?: string;
      payload: TelegramChannelAdAnalysisPayload;
    }) =>
      analysisId
        ? telegramChannelsApi.updateAdAnalysis(channelId, analysisId, payload)
        : telegramChannelsApi.createAdAnalysis(channelId, payload),
    onSuccess: (analysis) => {
      // The list preview contains server-derived analysis summaries.
      queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.list(),
        exact: true,
      });
      queryClient.invalidateQueries({
        queryKey: ["telegram-channel-ad-analyses", analysis.telegramChannelId],
      });
      setAnalysisEditor(null);
      pushToast(
        analysis.warning
          ? tx("Analysis saved. Sync warning: {warning}", { warning: analysis.warning })
          : tx("Ad analysis saved."),
        analysis.warning ? "info" : "success",
      );
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to save ad analysis.")),
        "error",
      ),
  });
  const deleteAnalysisMutation = useMutation({
    mutationFn: ({
      channelId,
      analysisId,
    }: {
      channelId: string;
      analysisId: string;
    }) => telegramChannelsApi.deleteAdAnalysis(channelId, analysisId),
    onSuccess: (analysis) => {
      queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.list(),
        exact: true,
      });
      queryClient.invalidateQueries({
        queryKey: ["telegram-channel-ad-analyses", analysis.telegramChannelId],
      });
      setDeletingAnalysis(null);
      pushToast(tx("Ad analysis deleted."), "success");
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to delete ad analysis.")),
        "error",
      ),
  });
  const deleteMutation = useMutation({
    mutationKey: telegramChannelKeys.deletion(),
    mutationFn: (id: string) => telegramChannelsApi.remove(id),
    onSuccess: (_result, channelId) => {
      removeTelegramChannelFromCaches(queryClient, channelId);
      setDeleting(null);
      pushToast(tx("Channel deleted with related data."), "success");
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to delete channel.")),
        "error",
      ),
  });
  /** Asks about every running deletion: the mutation itself remembers only the last one. */
  const isDeleting = (channelId: string) =>
    queryClient.isMutating({
      mutationKey: telegramChannelKeys.deletion(),
      predicate: (mutation) => mutation.state.variables === channelId,
    }) > 0;
  const {
    archiveMutation,
    restoreMutation,
  } = useTelegramChannelLifecycleMutations();
  const createNetworkMutation = useMutation({
    mutationFn: telegramChannelNetworksApi.create,
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: networkKeys.list(),
      });
      setNetworkFormOpen(false);
      pushToast(tx("Network created."), "success");
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to create network.")),
        "error",
      ),
  });
  const updateNetworkMutation = useMutation({
    mutationFn: async ({
      network,
      payload,
    }: {
      /** The network as it was shown to the person who edited it. */
      network: TelegramChannelNetwork;
      payload: UpdateTelegramChannelNetworkPayload;
    }) =>
      telegramChannelNetworksApi.update(
        network.id,
        await reconcileNetworkUpdate(network, payload),
      ),
    onSuccess: (updated, { network, payload }) => {
      const flags = ["isDefaultForVp", "isDefaultForLeads"] as const;
      if (flags.some((flag) => payload[flag] !== undefined && typeof updated[flag] === "boolean")) {
        queryClient.setQueriesData<TelegramChannelNetwork[]>({ queryKey: networkKeys.list(), predicate: (query) => query.queryKey[1] !== "options" }, (items) =>
          Array.isArray(items) ? items.map((item) => {
            const next = { ...item };
            for (const flag of flags) {
              if (payload[flag] === undefined || typeof updated[flag] !== "boolean") continue;
              if (item.id === network.id) next[flag] = updated[flag];
              else if (updated[flag]) next[flag] = false;
            }
            return next;
          }) : items,
        );
      }
      invalidateTelegramNetworkReads(queryClient, payload.isDefaultForVp !== undefined || payload.isDefaultForLeads !== undefined ? undefined : network.id);
      if (payload.isDefaultForVp === undefined && payload.isDefaultForLeads === undefined) {
        setEditingNetwork(null);
        setNetworkFormOpen(false);
      }
      pushToast(tx("Network updated."), "success");
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to update network.")),
        "error",
      ),
  });
  const deleteNetworkMutation = useMutation({
    mutationFn: (id: string) => telegramChannelNetworksApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: networkKeys.list(),
      });
      setDeletingNetwork(null);
      pushToast(tx("Network deleted."), "success");
    },
    onError: (requestError: unknown) =>
      pushToast(
        requestErrorMessage(requestError, tx("Failed to delete network.")),
        "error",
      ),
  });
  const syncNowMutation = useMutation({
    mutationFn: async ({
      channel,
      payload,
    }: {
      channel: TelegramChannel;
      payload: TelegramChannelSyncNowPayload;
    }) => {
      const progressId = `telegram-channel-sync:${channel.id}`;
      setProgress({
        id: progressId,
        title: tx("Sync {title}", { title: channel.title }),
        current: 0,
        total: 8,
        message: tx("Starting sync…"),
        iconUrl: channel.photoUrl || undefined,
      });
      try {
        const result = await syncTelegramChannelNowWithProgress(
          channel.id,
          (item, current, total) => {
            setProgress(
              syncProgressToToast({
                id: progressId,
                title: tx("Sync {title}", { title: channel.title }),
                item,
                current,
                total,
                iconUrl: channel.photoUrl || undefined,
              }),
            );
          },
          payload,
        );
        const partial = result?.status === "partial";
        const failed = result?.status === "failed";
        setProgress({
          id: progressId,
          title: tx("Sync {title}", { title: channel.title }),
          current: 8,
          total: 8,
          message: failed
            ? tx("Channel sync failed")
            : partial
              ? tx("Channel sync completed partially")
              : tx("Channel sync completed"),
          completed: !failed,
          successCount: failed ? 0 : partial ? 0 : 1,
          failedCount: failed ? 1 : 0,
          skippedCount: partial ? 1 : 0,
          iconUrl: channel.photoUrl || undefined,
        });
        scheduleProgressDismiss(clearProgress, progressId);
        return { channelId: channel.id, result };
      } catch (error) {
        clearProgress(progressId);
        throw error;
      }
    },
    onSettled: (_result, _error, { channel }) =>
      invalidateTelegramChannelQueries(queryClient, channel.id, {
        sourceAccessChanged: true,
      }),
    onSuccess: ({ result }) => {
      setSyncTargetChannel(null);
      pushToast(
        summarizeSync(result, tx),
        result?.status === "partial" ? "info" : "success",
        8000,
      );
    },
    onError: (requestError: unknown) =>
      pushToast(requestErrorMessage(requestError, tx("Sync failed.")), "error"),
  });

  return {
    importMutation,
    saveAnalysisMutation,
    deleteAnalysisMutation,
    deleteMutation,
    isDeleting,
    archiveMutation,
    restoreMutation,
    createNetworkMutation,
    updateNetworkMutation,
    deleteNetworkMutation,
    syncNowMutation,
  };
}
