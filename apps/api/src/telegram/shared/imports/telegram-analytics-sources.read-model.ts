import {
  TelegramChannelDataType,
  TelegramDataSourceStatus,
} from '@prisma/client';
import type { PrismaService } from '@api/prisma/prisma.service';
import type { TelegramSourceAccessService } from './telegram-source-access.service';
import {
  dataTypeLabels,
  TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS,
} from './telegram-source-access.types';

export async function analyticsSourcesReadModel(
  prisma: PrismaService,
  sourcesForChannel: TelegramSourceAccessService['sourcesForChannel'],
  workspaceId: string,
  channelId: string,
) {
  const [channel, sources, dataRows] = await Promise.all([
    prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId },
      select: {
        id: true,
        telegramChatId: true,
        title: true,
        username: true,
        currentSubscribersCount: true,
      },
    }),
    sourcesForChannel(workspaceId, channelId),
    prisma.telegramChannelDataSource.findMany({
      where: { workspaceId, channelId },
      orderBy: { syncedAt: 'desc' },
    }),
  ]);
  const latestByType = new Map<TelegramChannelDataType, typeof dataRows>();
  for (const row of dataRows) {
    const rows = latestByType.get(row.dataType) || [];
    if (
      !rows.length ||
      rows[0]?.syncedAt.getTime() === row.syncedAt.getTime()
    ) {
      rows.push(row);
      latestByType.set(row.dataType, rows);
    }
  }
  const usedBySource = new Map<string, Set<TelegramChannelDataType>>();
  const visibleSourceKeys = new Set(
    sources.map((source) => `${source.sourceType}:${source.sourceId}`),
  );
  for (const row of dataRows.filter(
    (item) =>
      item.status !== TelegramDataSourceStatus.FAILED &&
      visibleSourceKeys.has(`${item.sourceType}:${item.sourceId}`),
  )) {
    const key = `${row.sourceType}:${row.sourceId}`;
    const set = usedBySource.get(key) || new Set<TelegramChannelDataType>();
    set.add(row.dataType);
    usedBySource.set(key, set);
  }
  const dataAttribution = Object.values(TelegramChannelDataType).map(
    (dataType) => {
      const rows = latestByType.get(dataType) || [];
      const latestStatus = rows[0]?.status || TelegramDataSourceStatus.SKIPPED;
      const rawErrorMessage =
        rows.find((row) => row.errorMessage)?.errorMessage ||
        (rows.length ? null : 'No connected source has required permission');
      const statsUnavailableBecauseChannelIsTooSmall =
        dataType === TelegramChannelDataType.STATS &&
        latestStatus === TelegramDataSourceStatus.FAILED &&
        (channel?.currentSubscribersCount ?? 0) > 0 &&
        (channel?.currentSubscribersCount ?? 0) <
          TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS;
      const status = statsUnavailableBecauseChannelIsTooSmall
        ? TelegramDataSourceStatus.SKIPPED
        : latestStatus;
      const errorMessage = statsUnavailableBecauseChannelIsTooSmall
        ? `Stats are not available yet: Telegram usually opens channel analytics after ${TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS}+ subscribers. Current subscribers: ${channel?.currentSubscribersCount ?? 0}.`
        : rawErrorMessage;
      return {
        dataType,
        label: dataTypeLabels[dataType],
        status,
        sources: rows
          .filter((row) => row.status !== TelegramDataSourceStatus.FAILED)
          .map((row) => ({
            sourceId: row.sourceId,
            sourceType: row.sourceType,
            displayName: row.sourceDisplayName || null,
          })),
        syncedAt: rows[0]?.syncedAt || null,
        errorMessage,
      };
    },
  );
  return {
    channel,
    sources: sources.map((source) => ({
      ...source,
      usedFor: Array.from(
        usedBySource.get(`${source.sourceType}:${source.sourceId}`) || [],
      ),
    })),
    dataAttribution,
  };
}
