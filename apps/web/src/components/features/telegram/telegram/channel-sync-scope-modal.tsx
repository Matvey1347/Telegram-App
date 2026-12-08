"use client";

import { useState, type ReactNode, type ComponentProps } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import type { TelegramChannel, TelegramChannelSyncSelection } from "@/lib/api";
import type { TelegramManualSyncStage, TelegramManualSyncSection } from "@telegram-system/shared";
import { telegramChannelKeys } from "@/lib/query-keys";
import { scheduleProgressDismiss } from "@/lib/progress";
import { useAppToast } from "@/providers/toast-provider";
import { ManualChannelSyncPanel, useManualSyncCopy } from "./manual-channel-sync-panel";
import { useManualChannelSync } from "./use-manual-channel-sync";
import { ChannelPostSyncLimitField } from "./channel-post-sync-limit-field";

export const DEFAULT_CHANNEL_SYNC_SELECTION: TelegramChannelSyncSelection = {
  syncIncludePublicInfo: true,
  syncIncludeInviteLinks: true,
  syncIncludeHistoricalPosts: true,
  syncIncludePostMetrics: true,
  syncIncludeOlderPosts: true,
  syncIncludeChannelStats: true,
  syncIncludeManagedPosts: true,
  syncIncludeAudienceSnapshot: true,
};

const WORKSPACE_SYNC_SELECTION_STORAGE_KEY =
  "telegram:workspace-channel-sync-selection:v1";

function storedWorkspaceSyncSelection(): TelegramChannelSyncSelection {
  if (typeof window === "undefined") return DEFAULT_CHANNEL_SYNC_SELECTION;
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(WORKSPACE_SYNC_SELECTION_STORAGE_KEY) ||
        "null",
    ) as Partial<TelegramChannelSyncSelection> | null;
    if (!stored) return DEFAULT_CHANNEL_SYNC_SELECTION;
    return Object.fromEntries(
      Object.entries(DEFAULT_CHANNEL_SYNC_SELECTION).map(([key, fallback]) => [
        key,
        typeof stored[key as keyof TelegramChannelSyncSelection] === "boolean"
          ? stored[key as keyof TelegramChannelSyncSelection]
          : fallback,
      ]),
    ) as TelegramChannelSyncSelection;
  } catch {
    return DEFAULT_CHANNEL_SYNC_SELECTION;
  }
}

function storeWorkspaceSyncSelection(selection: TelegramChannelSyncSelection) {
  try {
    window.localStorage.setItem(
      WORKSPACE_SYNC_SELECTION_STORAGE_KEY,
      JSON.stringify(selection),
    );
  } catch {
    // Browser privacy/storage restrictions must not block synchronization.
  }
}

export function syncSelectionFromChannel(
  channel?: TelegramChannel | null,
): TelegramChannelSyncSelection {
  return {
    syncIncludePublicInfo:
      channel?.syncIncludePublicInfo ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludePublicInfo,
    syncIncludeInviteLinks:
      channel?.syncIncludeInviteLinks ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeInviteLinks,
    syncIncludeHistoricalPosts:
      channel?.syncIncludeHistoricalPosts ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeHistoricalPosts,
    syncIncludePostMetrics:
      channel?.syncIncludePostMetrics ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludePostMetrics,
    syncIncludeOlderPosts:
      channel?.syncIncludeOlderPosts ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeOlderPosts,
    syncIncludeChannelStats:
      channel?.syncIncludeChannelStats ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeChannelStats,
    syncIncludeManagedPosts:
      channel?.syncIncludeManagedPosts ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeManagedPosts,
    syncIncludeAudienceSnapshot:
      channel?.syncIncludeAudienceSnapshot ??
      DEFAULT_CHANNEL_SYNC_SELECTION.syncIncludeAudienceSnapshot,
  };
}

const SYNC_OPTIONS: Array<{
  key: keyof TelegramChannelSyncSelection;
  title: string;
  description: string;
}> = [
  {
    key: "syncIncludePublicInfo",
    title: "Public info",
    description: "Channel identity, title and subscribers.",
  },
  {
    key: "syncIncludeInviteLinks",
    title: "Invite links",
    description: "Joined and pending requests attribution.",
  },
  {
    key: "syncIncludeHistoricalPosts",
    title: "Posts",
    description: "Telegram posts and their historical rows.",
  },
  {
    key: "syncIncludePostMetrics",
    title: "Post metrics",
    description: "Views, reactions and post-level metrics.",
  },
  {
    key: "syncIncludeOlderPosts",
    title: "Older posts backfill",
    description: "Extra metrics pass for older posts.",
  },
  {
    key: "syncIncludeChannelStats",
    title: "Channel stats",
    description: "Broadcast analytics graphs and snapshots.",
  },
  {
    key: "syncIncludeManagedPosts",
    title: "Managed posts",
    description: "Managed post sync and remote status check.",
  },
  {
    key: "syncIncludeAudienceSnapshot",
    title: "Audience snapshot",
    description: "Save the latest audience estimate.",
  },
];

export function ChannelSyncScopeModal({
  open,
  title,
  description,
  helperText,
  selection,
  isSyncing,
  submitLabel,
  onClose,
  onSelectionChange,
  postLimit,
  onPostLimitChange,
  statusContent,
  onSubmit,
  onSyncAll,
  submitDisabled = false,
  syncAllDisabled = false,
}: {
  open: boolean;
  title: string;
  description: string;
  helperText: string;
  selection: TelegramChannelSyncSelection;
  isSyncing: boolean;
  submitLabel: string;
  onClose: () => void;
  onSelectionChange: (selection: TelegramChannelSyncSelection) => void;
  postLimit?: number;
  onPostLimitChange?: (value: number) => void;
  statusContent?: ReactNode;
  onSubmit: () => void;
  onSyncAll?: () => void;
  submitDisabled?: boolean;
  syncAllDisabled?: boolean;
}) {
  const selectedCount = SYNC_OPTIONS.filter(
    (option) => selection[option.key],
  ).length;

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-4">
        <div className="text-sm text-neutral-300">
          <p>{description}</p>
          <p className="mt-1 text-xs text-neutral-500">{helperText}</p>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {SYNC_OPTIONS.map((option) => (
            <div
              key={option.key}
              className="rounded-lg border border-neutral-800 bg-neutral-950/55 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500"
            >
              <label className="flex cursor-pointer items-start gap-3 p-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 rounded border-neutral-600 bg-neutral-950 text-blue-500"
                  checked={selection[option.key]}
                  onChange={(event) =>
                    onSelectionChange({
                      ...selection,
                      [option.key]: event.target.checked,
                    })
                  }
                />
                <span>
                  <span className="block text-sm font-medium text-white">
                    {option.title}
                  </span>
                  <span className="mt-1 block text-xs text-neutral-400">
                    {option.description}
                  </span>
                </span>
              </label>
              {option.key === "syncIncludeHistoricalPosts" &&
              postLimit !== undefined &&
              onPostLimitChange ? (
                <ChannelPostSyncLimitField
                  className="border-t border-neutral-800 px-3 py-2"
                  value={postLimit}
                  onChange={onPostLimitChange}
                />
              ) : null}
            </div>
          ))}
        </div>
        {statusContent}
        <div className="flex items-center justify-between gap-3 text-xs text-neutral-400">
          <span>
            Selected: {selectedCount}/{SYNC_OPTIONS.length}
          </span>
          <span>
            {isSyncing ? "Synchronization in progress…" : "Ready to sync"}
          </span>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={isSyncing}>
            Close
          </Button>
          {onSyncAll ? (
            <Button
              variant="secondary"
              onClick={onSyncAll}
              disabled={isSyncing || syncAllDisabled}
            >
              Sync all
            </Button>
          ) : null}
          <Button
            variant="primary"
            onClick={onSubmit}
            disabled={isSyncing || submitDisabled || selectedCount === 0}
          >
            {isSyncing ? "Syncing…" : submitLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function backgroundSyncStages(selection: TelegramChannelSyncSelection): TelegramManualSyncStage[] {
  const supported: [keyof TelegramChannelSyncSelection, TelegramManualSyncStage][] = [["syncIncludePublicInfo", "PUBLIC_INFO"], ["syncIncludeInviteLinks", "INVITE_LINKS"], ["syncIncludeHistoricalPosts", "HISTORICAL_POSTS"], ["syncIncludePostMetrics", "POST_METRICS"], ["syncIncludeOlderPosts", "OLDER_METRICS"], ["syncIncludeChannelStats", "BROADCAST_STATS"], ["syncIncludeAudienceSnapshot", "AUDIENCE_SNAPSHOT"]];
  const stages = supported.filter(([key]) => selection[key]).map(([, stage]) => stage);
  return stages.length === Object.values(selection).filter(Boolean).length ? stages : [];
}

function backgroundSyncSection(selection: TelegramChannelSyncSelection): TelegramManualSyncSection | undefined {
  const stages = backgroundSyncStages(selection);
  if (stages.length === 1) return stages[0];
  if (stages.length === 2 && stages.includes("PUBLIC_INFO") && stages.includes("BROADCAST_STATS")) return "PUBLIC_INFO_AND_STATS";
  if (stages.length > 1) return "SELECTION";
}

/** The channel form persists the selected settings with its durable admission. */
export function DurableChannelSyncScopeModal({channelId, ...props}: ComponentProps<typeof ChannelSyncScopeModal> & {channelId?: string}) {
  const sync = useManualChannelSync(props.open && Boolean(channelId), channelId);
  const section = backgroundSyncSection(props.selection);
  return <ChannelSyncScopeModal {...props}
    isSyncing={props.isSyncing || sync.busy}
    submitDisabled={props.submitDisabled || sync.anyActive || Boolean(section && !sync.ready)}
    syncAllDisabled={props.syncAllDisabled || sync.anyActive}
    statusContent={<><ManualChannelSyncPanel sync={sync} backgroundSection={section} />{!section && !sync.anyActive && props.statusContent}</>}
    onSubmit={() => {
      if (!section || !channelId) { props.onSubmit(); return; }
      void sync.admit({scope:"CHANNEL", channelId, section, ...(section === "SELECTION" && { sections: backgroundSyncStages(props.selection) }), saveSelection:true, postLimit:props.postLimit}).catch(() => undefined);
    }}
  />;
}

function requestErrorMessage(error: unknown, fallback: string) {
  const responseError = error as { response?: { data?: { message?: string } } };
  return responseError.response?.data?.message || fallback;
}

export function WorkspaceChannelSyncModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const manualSync = useManualChannelSync(open);
  const { text: syncCopy } = useManualSyncCopy();
  const { pushToast, setProgress, clearProgress } = useAppToast();
  const [selection, setSelection] = useState<TelegramChannelSyncSelection>(
    storedWorkspaceSyncSelection,
  );
  const backgroundSection = backgroundSyncSection(selection);
  const publicOnly = backgroundSection === "PUBLIC_INFO";
  const statsOnly = backgroundSection === "BROADCAST_STATS";
  const mixed = backgroundSection === "PUBLIC_INFO_AND_STATS";
  const updateSelection = (next: TelegramChannelSyncSelection) => {
    setSelection(next);
    storeWorkspaceSyncSelection(next);
  };
  const mutation = useMutation({
    mutationFn: () =>
      telegramChannelsApi.syncWorkspaceChannelsWithProgress(
        selection,
        (item, current, total) => {
          const stage =
            item.stageTotal && item.stageCurrent != null
              ? ` (${item.stageCurrent}/${item.stageTotal})`
              : "";
          setProgress({
            id: "workspace-channel-sync",
            title: "Sync all channels",
            current,
            total,
            message: `${item.channelTitle}: ${item.message}${stage}`,
            successCount: item.successful,
            failedCount: item.failed,
            skippedCount: item.skipped,
          });
        },
      ),
    onMutate: () => {
      setProgress({
        id: "workspace-channel-sync",
        title: "Sync all channels",
        message: "Synchronizing active channels your workspace can administer…",
      });
    },
    onSuccess: async (result) => {
      setProgress({
        id: "workspace-channel-sync",
        title: "Sync all channels",
        message:
          result.summary ||
          `Synced ${result.successful}/${result.total} channels.`,
        completed: true,
        successCount: result.successful,
        failedCount: result.failed,
        skippedCount: result.skipped,
      });
      scheduleProgressDismiss(clearProgress, "workspace-channel-sync");
      onClose();
      // The aggregate run can update every channel card. Refetch the list
      // family once instead of issuing a browser request per channel.
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.lists(),
      });
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.cardLists(),
      });
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.trafficAttributions(),
      });
      pushToast(
        result.summary ||
          `Synced ${result.successful}/${result.total} channels.`,
        result.failed > 0 ? "info" : "success",
        8000,
      );
    },
    onError: (error: unknown) => {
      clearProgress("workspace-channel-sync");
      pushToast(
        requestErrorMessage(error, "Workspace channel sync failed."),
        "error",
      );
    },
  });

  return (
    <ChannelSyncScopeModal
      open={open}
      title="Sync all channels"
      description="Choose what to synchronize across active channels your workspace can administer."
      helperText="This runs as one workspace operation. Channel-specific saved scopes are not changed."
      selection={selection}
      isSyncing={mutation.isPending || manualSync.busy}
      submitDisabled={manualSync.anyActive || (Boolean(backgroundSection) && !manualSync.ready)}
      statusContent={<ManualChannelSyncPanel sync={manualSync} backgroundSection={backgroundSection} />}
      submitLabel={publicOnly ? syncCopy("telegram.channels.manualSync.submit") : statsOnly ? syncCopy("telegram.channels.manualSync.statsSubmit") : mixed ? syncCopy("telegram.channels.manualSync.mixedSubmit") : "Sync all channels"}
      onClose={onClose}
      onSelectionChange={updateSelection}
      onSubmit={() => {
        if (publicOnly) void manualSync.admit({ scope: "WORKSPACE" }).catch(() => undefined);
        else if (statsOnly) void manualSync.admit({ scope: "WORKSPACE", section: "BROADCAST_STATS" }).catch(() => undefined);
        else if (mixed) void manualSync.admit({ scope: "WORKSPACE", section: "PUBLIC_INFO_AND_STATS" }).catch(() => undefined);
        else if (backgroundSection) void manualSync.admit({ scope: "WORKSPACE", section: backgroundSection, ...(backgroundSection === "SELECTION" && { sections: backgroundSyncStages(selection) }) }).catch(() => undefined);
        else mutation.mutate();
      }}
    />
  );
}
