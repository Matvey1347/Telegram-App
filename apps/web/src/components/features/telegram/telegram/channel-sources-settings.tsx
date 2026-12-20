"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramChannel, TelegramChannelSyncSelection } from "@/lib/api";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import {
  ErrorState,
  EmptyState,
  LoadingState,
  ToggleRow,
} from "@/components/ui/primitives";
import { ChannelPostSyncLimitField } from "./channel-post-sync-limit-field";
import { TelegramSourceAvatar } from "./telegram-source-avatar";
import { useOptionalI18n } from "@/providers/i18n-provider";

const syncOptions: Array<[keyof TelegramChannelSyncSelection, string, string]> = [
  ["syncIncludeChannelStats", "Channel statistics", "Статистика канала"],
  ["syncIncludeAudienceSnapshot", "Audience snapshot", "Снимок аудитории"],
  ["syncIncludePostMetrics", "Post metrics", "Метрики постов"],
  ["syncIncludePublicInfo", "Public info", "Публичная информация"],
  ["syncIncludeInviteLinks", "Invite links", "Инвайт-ссылки"],
  ["syncIncludeManagedPosts", "Managed posts", "Управляемые посты"],
  ["syncIncludeHistoricalPosts", "Post history", "История постов"],
  ["syncIncludeOlderPosts", "Older posts", "Старые посты"],
];

export function ChannelSourcesSettings({
  channel,
  autoSyncEnabled,
  syncChanges,
  onSyncChange,
  postSyncLimit,
  onAutoSyncChange,
  onPostSyncLimitChange,
}: {
  channel: TelegramChannel;
  autoSyncEnabled: boolean;
  syncChanges: Partial<TelegramChannelSyncSelection>;
  onSyncChange: (key: keyof TelegramChannelSyncSelection, value: boolean) => void;
  postSyncLimit: number;
  onAutoSyncChange: (enabled: boolean) => void;
  onPostSyncLimitChange: (value: number) => void;
}) {
  const isRussian = useOptionalI18n()?.locale === "ru";
  const statsEnabled = syncChanges.syncIncludeChannelStats ?? channel.syncIncludeChannelStats;
  const sources = useQuery({
    queryKey: telegramChannelKeys.analyticsSources(channel.id),
    queryFn: () => telegramChannelsApi.analyticsSources(channel.id),
  });

  return (
    <div className="space-y-4">
      <ToggleRow
        checked={autoSyncEnabled}
        onChange={onAutoSyncChange}
        label={isRussian ? "Автосинхронизация" : "Automatic sync"}
        description={isRussian ? "Автоматически собирать включённые источники." : "Automatically collect enabled sources."}
      />
      {autoSyncEnabled && statsEnabled === false ? (
        <div className="rounded-lg border border-amber-700 p-3 text-sm text-amber-200">
          <p>{isRussian ? "Автосинхронизация включена, но статистика канала отключена." : "Automatic sync is on, but channel statistics are disabled."}</p>
          <button type="button" className="mt-2 underline" onClick={() => onSyncChange("syncIncludeChannelStats", true)}>
            {isRussian ? "Включить статистику канала" : "Enable channel statistics"}
          </button>
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {syncOptions.map(([key, english, russian]) => {
          const value = syncChanges[key] ?? channel[key];
          return <ToggleRow key={key} label={isRussian ? russian : english} checked={value === true}
            disabled={value === undefined} onChange={(enabled) => onSyncChange(key, enabled)}
            description={value === undefined ? (isRussian ? "Состояние неизвестно" : "Status unknown") : undefined} />;
        })}
      </div>
      <ChannelPostSyncLimitField
        className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-3"
        value={postSyncLimit}
        onChange={onPostSyncLimitChange}
      />
      {sources.isLoading ? <LoadingState /> : null}
      {sources.isError ? (
        <ErrorState text="Could not load channel sources." onRetry={() => void sources.refetch()} />
      ) : null}
      {!sources.isLoading &&
      !sources.isError &&
      !sources.data?.sources.length ? (
        <EmptyState text="No connected sources yet." />
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {sources.data?.sources.map((source) => (
          <div
            key={`${source.sourceType}:${source.sourceId}`}
            className="flex items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3"
          >
            <TelegramSourceAvatar
              avatarUrl={source.avatarUrl}
              sourceType={source.sourceType}
              alt={source.displayName}
              size="md"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">
                {source.displayName}
              </p>
              <p className="truncate text-xs text-neutral-400">
                {source.sourceType}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
