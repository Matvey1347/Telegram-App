"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import type { TelegramChannel, TelegramChannelSyncSelection } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { ChannelPostSyncLimitField } from "./channel-post-sync-limit-field";
import { useUiText } from "@/i18n/ui-text";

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
  onSubmit: (payload: TelegramChannelSyncSelection & { postLimit?: number }) => void;
  onSyncAll?: () => void;
}) {
  const tx = useUiText();
  const selectedCount = SYNC_OPTIONS.filter(
    (option) => selection[option.key],
  ).length;

  const footer = (
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" onClick={onClose} disabled={isSyncing}>
        {tx("Close")}
      </Button>
      {onSyncAll ? (
        <Button variant="secondary" onClick={onSyncAll} disabled={isSyncing}>
          {tx("Sync all")}
        </Button>
      ) : null}
      <Button
        variant="primary"
        loading={isSyncing}
        onClick={() => onSubmit({ ...selection, postLimit })}
        disabled={isSyncing || selectedCount === 0}
      >
        {submitLabel}
      </Button>
    </div>
  );

  return (
    <Modal open={open} onClose={onClose} title={title} loading={isSyncing} footer={footer}>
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
                    {tx(option.title)}
                  </span>
                  <span className="mt-1 block text-xs text-neutral-400">
                    {tx(option.description)}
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
            {tx("Selected: {count}/{total}", { count: selectedCount, total: SYNC_OPTIONS.length })}
          </span>
          <span>
            {isSyncing ? tx("Synchronization in progress…") : tx("Ready to sync")}
          </span>
        </div>
      </div>
    </Modal>
  );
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
  const tx = useUiText();
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const [selection, setSelection] = useState<TelegramChannelSyncSelection>(
    storedWorkspaceSyncSelection,
  );
  const updateSelection = (next: TelegramChannelSyncSelection) => {
    setSelection(next);
    storeWorkspaceSyncSelection(next);
  };
  const mutation = useMutation({
    mutationFn: () =>
      telegramChannelsApi.syncWorkspaceChannelsWithProgress(selection, () => undefined),
    onSuccess: async (result) => {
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
          tx("Synced {successful}/{total} channels.", { successful: result.successful, total: result.total }),
        result.failed > 0 ? "info" : "success",
        8000,
      );
    },
    onError: (error: unknown) => {
      pushToast(
        requestErrorMessage(error, tx("Workspace channel sync failed.")),
        "error",
      );
    },
  });

  return (
    <ChannelSyncScopeModal
      open={open}
      title={tx("Sync all channels")}
      description={tx("Choose what to synchronize across active channels your workspace can administer.")}
      helperText={tx("This runs as one workspace operation. Channel-specific saved scopes are not changed.")}
      selection={selection}
      isSyncing={mutation.isPending}
      submitLabel={tx("Sync all channels")}
      onClose={onClose}
      onSelectionChange={updateSelection}
      onSubmit={() => mutation.mutate()}
    />
  );
}
