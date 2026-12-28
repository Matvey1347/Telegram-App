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
  Button,
} from "@/components/ui/primitives";
import { ChannelPublishersSettings } from "./channel-publishers-settings";
import { ChannelPostSyncLimitField } from "./channel-post-sync-limit-field";
import { TelegramSourceAvatar } from "./telegram-source-avatar";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useWindowText } from "./use-window-text";
import { formatDateTime } from "@/lib/date-format";
import {
  sourceErrorReason,
  sourceHealthDescription,
} from "./channel-source-health-display";

const syncOptions: Array<[keyof TelegramChannelSyncSelection, string, string]> =
  [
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
  hasUnsavedChanges,
  onAutoSyncChange,
  onPostSyncLimitChange,
  publisherDraft,
  onPublisherDraftChange,
}: {
  channel: TelegramChannel;
  autoSyncEnabled?: boolean;
  syncChanges: Partial<TelegramChannelSyncSelection>;
  onSyncChange: (
    key: keyof TelegramChannelSyncSelection,
    value: boolean,
    baseline?: boolean | null,
  ) => void;
  postSyncLimit: number;
  hasUnsavedChanges: boolean;
  onAutoSyncChange: (enabled: boolean, baseline: boolean) => void;
  onPostSyncLimitChange: (value: number) => void;
  publisherDraft: string[] | null;
  onPublisherDraftChange: (draft: string[] | null, saved: string[]) => void;
}) {
  const isRussian = useOptionalI18n()?.locale === "ru";
  const { say } = useWindowText();
  const sources = useQuery({
    queryKey: telegramChannelKeys.analyticsSources(channel.id),
    queryFn: () => telegramChannelsApi.analyticsSources(channel.id),
  });
  const health = sources.data?.sourceHealth;
  const stats = health?.syncIncludeChannelStats;
  const savedAutoSync =
    stats?.autoSyncEnabled ?? channel.autoSyncEnabled ?? false;
  const statsDisabled =
    savedAutoSync &&
    (stats
      ? stats.status === "disabled"
      : channel.syncIncludeChannelStats === false);
  const warnings = savedAutoSync
    ? syncOptions.filter(([key]) => {
        const item = health?.[key];
        return (
          item &&
          !(key === "syncIncludeChannelStats" && item.status === "disabled") &&
          (item.isStale ||
            item.status === "disabled" ||
            item.status === "error")
        );
      })
    : [];

  return (
    <div className="space-y-4">
      <ToggleRow
        checked={
          autoSyncEnabled ??
          stats?.autoSyncEnabled ??
          channel.autoSyncEnabled ??
          true
        }
        onChange={(enabled) =>
          onAutoSyncChange(
            enabled,
            stats?.autoSyncEnabled ?? channel.autoSyncEnabled ?? true,
          )
        }
        label={isRussian ? "Автосинхронизация" : "Automatic sync"}
        description={
          isRussian
            ? "Автоматически собирать включённые источники."
            : "Automatically collect enabled sources."
        }
      />
      {statsDisabled ? (
        <div className="rounded-lg border border-amber-700 p-3 text-sm text-amber-200">
          <p>
            {isRussian
              ? "Автосинхронизация включена, но статистика канала отключена."
              : "Automatic sync is on, but channel statistics are disabled."}
          </p>
          {stats?.lastSuccessAt ? (
            <p>
              {isRussian
                ? "Последний подтверждённый сбор"
                : "Last confirmed collection"}
              : {formatDateTime(stats.lastSuccessAt, isRussian ? "ru" : "en")}
            </p>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            className="mt-2"
            onClick={() =>
              onSyncChange(
                "syncIncludeChannelStats",
                true,
                stats?.enabled ?? channel.syncIncludeChannelStats,
              )
            }
          >
            {isRussian
              ? "Включить статистику канала"
              : "Enable channel statistics"}
          </Button>
        </div>
      ) : null}
      {warnings.map(([key, english, russian]) => {
        const item = health![key];
        const title = isRussian ? russian : english;
        return (
          <div
            key={key}
            className="rounded-lg border border-amber-700 p-3 text-sm text-amber-200"
          >
            {item.status === "disabled" ? (
              <>
                <p>
                  {isRussian
                    ? `Автосинхронизация включена, но источник «${title}» выключен.`
                    : `Automatic sync is on, but ${title} is disabled.`}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-2"
                  onClick={() =>
                    onSyncChange(key, true, item.enabled ?? channel[key])
                  }
                >
                  {isRussian ? `Включить ${title}` : `Enable ${title}`}
                </Button>
              </>
            ) : item.errorCode === "INVITE_LINKS_PARTIAL" ? (
              <p>
                {title} · {sourceErrorReason(item.errorCode, isRussian)}
              </p>
            ) : item.status === "error" && !item.isStale ? (
              <p>
                {isRussian
                  ? `Автосинхронизация включена, но сбор «${title}» завершился ошибкой: ${sourceErrorReason(item.errorCode, true)}.`
                  : `Automatic sync is on, but ${title} failed: ${sourceErrorReason(item.errorCode, false)}.`}
              </p>
            ) : (
              <p>
                {isRussian
                  ? `Автосинхронизация включена; последний подтверждённый сбор «${title}»: ${item.lastSuccessAt ? formatDateTime(item.lastSuccessAt, "ru") : "неизвестно"}.`
                  : `Automatic sync is on; the last confirmed collection for ${title} was ${item.lastSuccessAt ? formatDateTime(item.lastSuccessAt, "en") : "unknown"}.`}
              </p>
            )}
          </div>
        );
      })}
      {hasUnsavedChanges ? (
        <p role="status" className="text-xs text-neutral-400">
          {isRussian ? "Не сохранено" : "Unsaved changes"}
        </p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {syncOptions.map(([key, english, russian]) => {
          const baseline = health?.[key]?.enabled ?? channel[key];
          const value = syncChanges[key] ?? baseline;
          return (
            <ToggleRow
              key={key}
              label={isRussian ? russian : english}
              checked={value === true}
              disabled={value == null}
              onChange={(enabled) => onSyncChange(key, enabled, baseline)}
              description={sourceHealthDescription(health?.[key], isRussian)}
            />
          );
        })}
      </div>
      <ChannelPostSyncLimitField
        className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-3"
        value={postSyncLimit}
        onChange={onPostSyncLimitChange}
      />
      {sources.isLoading ? <LoadingState /> : null}
      {sources.isError ? (
        <ErrorState
          text={say("channelWindows.sourcesFailed")}
          onRetry={() => void sources.refetch()}
        />
      ) : null}
      {!sources.isLoading &&
      !sources.isError &&
      !sources.data?.sources.length ? (
        <EmptyState text={say("channelWindows.noSources")} />
      ) : null}
      {sources.data ? (
        <ChannelPublishersSettings
          channelId={channel.id}
          sources={sources.data.sources}
          draft={publisherDraft}
          onDraftChange={onPublisherDraftChange}
        />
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
