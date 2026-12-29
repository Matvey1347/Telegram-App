import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { TelegramQrLoginAccount } from "@telegram-system/shared";
import {
  adCampaignKeys,
  dashboardKeys,
  networkKeys,
  telegramAccountKeys,
  telegramChannelKeys,
  telegramPostKeys,
  telegramPublicationScheduleKeys,
} from "../../query-keys";
import { patchTelegramChannelCaches } from "./telegram-channel-cache";
import { telegramMessageTemplateKeys } from "./telegram-channel-message-templates-api";
import type { TelegramChannel } from "@/lib/api-types/telegram/telegram-channels";
import type { TelegramUserAccount } from "@/lib/api-types/telegram/telegram-sources";

function serializedDate(value: string | null | undefined) {
  return value ?? undefined;
}

/** Reuses the authoritative login result and refetches only sync-derived reads. */
export async function reconcileTelegramQrLoginSuccess(
  queryClient: QueryClient,
  account: TelegramQrLoginAccount,
) {
  queryClient.setQueryData<TelegramUserAccount[]>(
    telegramAccountKeys.accounts(),
    (current = []) =>
      current.map((existing) =>
        existing.id === account.id
          ? {
              ...existing,
              ...account,
              phoneMasked: account.phoneMasked ?? undefined,
              telegramUserId: account.telegramUserId ?? undefined,
              username: account.username ?? undefined,
              firstName: account.firstName ?? undefined,
              lastName: account.lastName ?? undefined,
              photoUrl: account.photoUrl ?? undefined,
              nameColor: account.nameColor ?? undefined,
              premiumCheckedAt: serializedDate(account.premiumCheckedAt),
              lastErrorMessage: account.lastErrorMessage ?? undefined,
              lastCheckedAt: serializedDate(account.lastCheckedAt),
              lastSyncedAt: serializedDate(account.lastSyncedAt),
            }
          : existing,
      ),
  );

  await Promise.all([
    queryClient.invalidateQueries({ queryKey: telegramAccountKeys.accounts() }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.sourceChannels(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.sources() }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.publishingCapabilities(),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.analyticsSources(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.cardLists(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
  ]);
}

/** A settings PATCH returns the channel; only its derived read models need GETs. */
export async function reconcileTelegramChannelSettings(
  queryClient: QueryClient,
  channel: TelegramChannel,
) {
  patchTelegramChannelCaches(queryClient, channel);
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.analytics(channel.id),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.audience(channel.id),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.financialSummary(channel.id),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.trafficAttribution(channel.id),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramMessageTemplateKeys.sources(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
    queryClient.invalidateQueries({ queryKey: networkKeys.list() }),
  ]);
}

export async function invalidateTelegramAccessQueries(
  queryClient: QueryClient,
  { includeBots = true }: { includeBots?: boolean } = {},
) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: telegramAccountKeys.accounts() }),
    ...(includeBots
      ? [
          queryClient.invalidateQueries({
            queryKey: telegramAccountKeys.bots(),
          }),
        ]
      : []),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.sourceChannels(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.sources() }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.publishingCapabilities(),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.analyticsSources(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.cardLists(),
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
    queryClient.invalidateQueries({ queryKey: networkKeys.list() }),
  ]);
}

/** Everything that shows a channel: what its sync or its edit may change. */
export function telegramChannelQueryKeys(
  channelId: string,
  { sourceAccessChanged = false }: { sourceAccessChanged?: boolean } = {},
): QueryKey[] {
  return [
    telegramChannelKeys.lists(),
    telegramChannelKeys.cardLists(),
    dashboardKeys.summary(),
    telegramChannelKeys.selects(),
    networkKeys.list(),
    telegramChannelKeys.detail(channelId),
    telegramChannelKeys.analytics(channelId),
    telegramPostKeys.channelPosts(channelId),
    telegramChannelKeys.analyticsSources(channelId),
    ...(sourceAccessChanged ? [
      [...telegramChannelKeys.sources(), channelId],
      telegramChannelKeys.publishingCapabilities(),
    ] : []),
    telegramChannelKeys.audience(channelId),
    telegramChannelKeys.financialSummary(channelId),
    telegramChannelKeys.trafficAttribution(channelId),
    telegramChannelKeys.inviteLinks(channelId),
    telegramChannelKeys.audienceSnapshots(channelId),
    telegramPostKeys.managedLists(channelId),
    telegramPostKeys.managedCalendar(channelId),
    telegramPublicationScheduleKeys.occurrencesRoot(),
    telegramPublicationScheduleKeys.occurrencesByChannelsRoot(),
    telegramPostKeys.postGroups(channelId),
    telegramPostKeys.linkTargets(channelId),
    adCampaignKeys.list(),
    telegramChannelKeys.campaigns(channelId),
  ];
}

export async function invalidateTelegramChannelQueries(
  queryClient: QueryClient,
  channelId: string,
  options?: { sourceAccessChanged?: boolean },
) {
  await Promise.all(
    telegramChannelQueryKeys(channelId, options).map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/** Refreshes only reads affected by a channel post-metrics correction. */
export async function invalidateTelegramPostMetricReads(
  queryClient: QueryClient,
  channelId: string,
) {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: telegramPostKeys.channelPosts(channelId),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.analytics(channelId),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.audience(channelId),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.financialSummary(channelId),
    }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.audienceSnapshots(channelId),
    }),
  ]);
}

/** Invalidates only financial card summaries linked to the changed transaction. */
export async function invalidateTelegramChannelCardSummaries(
  queryClient: QueryClient,
  channelIds: string[],
) {
  const uniqueChannelIds = [...new Set(channelIds.filter(Boolean))];
  if (uniqueChannelIds.length === 0) return;
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.cardLists(),
    }),
    queryClient.invalidateQueries({ queryKey: networkKeys.list() }),
    ...uniqueChannelIds.map((channelId) =>
      queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.financialSummary(channelId),
      }),
    ),
  ]);
}
