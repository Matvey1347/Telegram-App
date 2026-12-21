import {
  TELEGRAM_CHANNEL_SOURCE_KEYS,
  type TelegramChannelSourceKey,
  type TelegramChannelSourcesHealth,
} from '@telegram-system/shared';

type Evidence = Partial<Record<TelegramChannelSourceKey, boolean>> & {
  autoSyncEnabled?: boolean;
  lastPublicSyncedAt?: Date | null;
  statsSnapshots?: { syncedAt: Date }[];
  audienceSnapshots?: { collectedAt: Date }[];
  syncSourceStates?: {
    source: string;
    status: string;
    lastAttemptAt: Date;
    lastSuccessAt: Date | null;
    lastErrorCode: string | null;
  }[];
};

/** Shared bounded reads for channel cards, settings, and dashboard ratings. */
export function channelSourceEvidenceSelect(workspaceId: string) {
  return {
    syncSourceStates: {
      select: {
        source: true as const,
        status: true as const,
        lastAttemptAt: true as const,
        lastSuccessAt: true as const,
        lastErrorCode: true as const,
      },
    },
    statsSnapshots: {
      where: {
        workspaceId,
        normalizedStats: { path: ['status'], equals: 'available' },
      },
      orderBy: { syncedAt: 'desc' as const },
      take: 1,
      select: { syncedAt: true as const },
    },
  };
}

export function buildChannelSourceHealth(
  channel: Evidence,
  now = new Date(),
): TelegramChannelSourcesHealth {
  const fallbackBySource: Partial<
    Record<TelegramChannelSourceKey, Date | null>
  > = {
    syncIncludeChannelStats: channel.statsSnapshots?.[0]?.syncedAt,
    syncIncludeAudienceSnapshot: channel.audienceSnapshots?.[0]?.collectedAt,
    syncIncludePublicInfo: channel.lastPublicSyncedAt,
  };
  return Object.fromEntries(
    TELEGRAM_CHANNEL_SOURCE_KEYS.map((key) => {
      const state = channel.syncSourceStates?.find((row) => row.source === key);
      const fallback = fallbackBySource[key];
      const lastSuccessAt =
        [state?.lastSuccessAt, fallback]
          .filter((date): date is Date => date instanceof Date)
          .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      const ageDays = lastSuccessAt
        ? Math.max(
            0,
            Math.floor((now.getTime() - lastSuccessAt.getTime()) / 86_400_000),
          )
        : null;
      const isStale = Boolean(
        channel[key] === true &&
        lastSuccessAt &&
        now.getTime() - lastSuccessAt.getTime() > 3 * 86_400_000,
      );
      const recoveredWithoutReceipt =
        state?.status === 'error' && fallback && fallback > state.lastAttemptAt;
      let status: TelegramChannelSourcesHealth[TelegramChannelSourceKey]['status'] =
        'unknown';
      if (channel.autoSyncEnabled === false || channel[key] === false)
        status = 'disabled';
      else if (
        channel.autoSyncEnabled &&
        channel[key] &&
        state &&
        !recoveredWithoutReceipt
      ) {
        if (state.status === 'error') status = 'error';
        else if (state.status === 'success' && lastSuccessAt)
          status = isStale ? 'stale' : 'ok';
      }
      return [
        key,
        {
          enabled: channel[key] ?? null,
          status,
          lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
          ageDays,
          isStale,
          autoSyncEnabled: channel.autoSyncEnabled === true,
          errorCode: status === 'error' ? (state?.lastErrorCode ?? null) : null,
        },
      ];
    }),
  ) as TelegramChannelSourcesHealth;
}
