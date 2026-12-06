import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramSourceType,
} from '@prisma/client';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramExpectedIdentityMismatch } from '@api/telegram/shared/mtproto/telegram-mtproto-expected-identity';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { ApplicationLoggerService } from '../../operations/application-logs/application-logger.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { PublicInfoAccountRateLimit } from './telegram-public-info-observation';
import {
  MAX_BROADCAST_STATS_OBSERVATION_POINTS,
  persistBroadcastStatsObservation,
  type BroadcastStatsObservationPoint,
  type BroadcastStatsObservationAccepted,
} from './telegram-broadcast-stats-observation.store';
import { TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS } from './telegram-channels.internal';

type StatsExecution = {
  actorUserId?: string;
  deferDeniedSource?: boolean;
  beforeRemote(accountId: string): Promise<void>;
  assertLive(tx: Prisma.TransactionClient): Promise<unknown>;
  onCommitted(
    tx: Prisma.TransactionClient,
    result: BroadcastStatsObservationAccepted,
  ): Promise<void>;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown, fallback: string) {
  return typeof value === 'string' && value ? value : fallback;
}

@Injectable()
export class TelegramBroadcastStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly applicationLogger: ApplicationLoggerService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
  ) {}

  async syncBroadcastStats(
    userId: string,
    channelId: string,
    dto: { telegramUserAccountId?: string },
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const explicit = dto.telegramUserAccountId;
    const frozen = explicit
      ? undefined
      : await this.prisma.telegramChannel.findFirst({
          where: {
            id: channelId,
            workspaceId,
            isActive: true,
            archivedAt: null,
          },
          select: { telegramChatId: true },
        });
    if (!explicit && !frozen)
      throw new NotFoundException('Telegram channel not found');
    const candidates = explicit
      ? [explicit]
      : await this.statsAccountCandidates(workspaceId, channelId);
    let result:
      | Awaited<
          ReturnType<
            TelegramBroadcastStatsService['syncBroadcastStatsForWorkspace']
          >
        >
      | undefined;
    let lastError: Error | undefined;
    for (const accountId of candidates) {
      try {
        result = await this.syncBroadcastStatsForWorkspace(
          workspaceId,
          channelId,
          accountId,
          undefined,
          frozen?.telegramChatId,
        );
        // A known rate limit or denied source may have an independent eligible
        // linked alternative. Do not issue a second read after useful data.
        if (
          result.success ||
          !['flood_wait', 'no_admin_rights'].includes(result.normalizedStatus)
        )
          break;
      } catch (error) {
        if (
          explicit ||
          !(
            error instanceof BadRequestException ||
            error instanceof TelegramExpectedIdentityMismatch
          )
        )
          throw error;
        lastError = error;
      }
    }
    if (!result)
      throw (
        lastError ??
        new BadRequestException(
          'No connected Telegram source for broadcast stats',
        )
      );
    this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
      userId,
      workspaceId,
    );
    return result;
  }

  private async statsAccountCandidates(workspaceId: string, channelId: string) {
    const [sources, links] = await Promise.all([
      this.sourceAccessService.sourcesForChannel(workspaceId, channelId),
      this.prisma.telegramChannelAdminLink.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          telegramUserAccountIntegration: {
            workspaceId,
            isActive: true,
            status: 'connected',
          },
        },
        select: { telegramUserAccountIntegrationId: true },
        orderBy: { telegramUserAccountIntegrationId: 'asc' },
      }),
    ]);
    const ranked = sources
      .filter((source) => source.sourceType === TelegramSourceType.MTPROTO)
      .sort(
        (a, b) =>
          this.sourceAccessService.scoreSource(
            b,
            TelegramChannelDataType.STATS,
          ) -
          this.sourceAccessService.scoreSource(
            a,
            TelegramChannelDataType.STATS,
          ),
      )
      .map((source) => source.sourceId);
    return [
      ...new Set([
        ...ranked,
        ...links.map((link) => link.telegramUserAccountIntegrationId),
      ]),
    ].slice(0, 5);
  }

  async syncBroadcastStatsForWorkspace(
    workspaceId: string,
    channelId: string,
    accountId: string,
    execution?: StatsExecution,
    expectedChatId?: string | null,
  ) {
    const startedAt = Date.now();
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId, isActive: true, archivedAt: null },
      select: {
        id: true,
        workspaceId: true,
        username: true,
        telegramChatId: true,
        telegramAccessHash: true,
        inviteLink: true,
        currentSubscribersCount: true,
      },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
    if (
      expectedChatId !== undefined &&
      channel.telegramChatId !== expectedChatId
    )
      return {
        source: 'mtproto',
        success: false,
        normalizedStatus: 'identity_changed',
        sourceStatus: TelegramDataSourceStatus.SKIPPED,
        snapshot: null,
        pointsUpserted: 0,
        audienceSnapshot: null,
      };
    const account = await this.telegramChannelAccessService.connectedAccount(
      workspaceId,
      channelId,
      accountId,
    );
    const canonicalChatId = normalizeTelegramChannelId(channel.telegramChatId);
    if (
      !canonicalChatId ||
      !/^[1-9]\d*$/.test(canonicalChatId) ||
      !/^[1-9]\d*$/.test(account.telegramUserId ?? '')
    )
      throw new BadRequestException(
        'Broadcast stats require a verified channel and Telegram account identity',
      );
    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(channel);
    await execution?.beforeRemote(account.id);
    const [preflight] = await this.prisma.$queryRaw<
      { observedAt: Date; retryAfter: Date | null }[]
    >`
      SELECT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS "observedAt",
        "manualSyncRetryAfter" AS "retryAfter"
      FROM "TelegramUserAccountIntegration"
      WHERE "id" = ${account.id} AND "workspaceId" = ${workspaceId}
        AND "isActive" AND "status" = 'connected'
        AND "telegramUserId" = ${account.telegramUserId} AND "updatedAt" = ${account.updatedAt}
    `;
    if (!preflight)
      throw new BadRequestException(
        'Telegram statistics source changed before the read',
      );
    const { observedAt, retryAfter } = preflight;
    if (retryAfter && retryAfter > observedAt) {
      return {
        source: 'mtproto',
        success: false,
        normalizedStatus: 'flood_wait',
        sourceStatus: TelegramDataSourceStatus.SKIPPED,
        snapshot: null,
        pointsUpserted: 0,
        audienceSnapshot: null,
      };
    }
    const stats = await this.mtprotoClient.getBroadcastStats({
      ...this.telegramChannelAccessService.accountCredentials(account),
      channel: channelReference,
      readOnly: true,
      expectedTelegramUserId: account.telegramUserId!,
    });
    const normalizedStatus = stats.normalized.status;
    const warnings = stats.warnings.map((warning) =>
      sanitizeOperationalError(warning, 'Telegram statistics warning'),
    );
    const available = normalizedStatus === 'available';
    const wait =
      'floodWaitSeconds' in stats.normalized
        ? stats.normalized.floodWaitSeconds
        : null;
    // A provider wait without a specified duration gets a conservative
    // operational cooldown, not an asserted Telegram retry deadline.
    const cooldownMs =
      normalizedStatus === 'flood_wait'
        ? wait != null
          ? wait * 1000
          : 5 * 60_000
        : null;
    if (execution && cooldownMs != null)
      throw new PublicInfoAccountRateLimit(
        account.id,
        account.telegramUserId!,
        cooldownMs,
      );
    const errorCode =
      'errorCode' in stats.normalized ? stats.normalized.errorCode : null;
    const stableUnavailable =
      normalizedStatus === 'no_admin_rights' ||
      (normalizedStatus === 'unavailable' &&
        /^(?:STATS_NOT_AVAILABLE|STATS_UNAVAILABLE|CHANNEL_INVALID|BROADCAST_REQUIRED)$/.test(
          errorCode ?? '',
        ));
    if (
      execution &&
      !available &&
      normalizedStatus !== 'flood_wait' &&
      !stableUnavailable
    )
      throw new Error('Telegram broadcast statistics read temporarily failed');
    if (execution?.deferDeniedSource && normalizedStatus === 'no_admin_rights')
      return {
        source: 'mtproto',
        success: false,
        normalizedStatus,
        sourceStatus: TelegramDataSourceStatus.FAILED,
        snapshot: null,
        pointsUpserted: 0,
        audienceSnapshot: null,
      };
    const subscribers = channel.currentSubscribersCount ?? 0;
    const eligibilityError =
      'errorCode' in stats.normalized &&
      /^(?:STATS_NOT_AVAILABLE|STATS_UNAVAILABLE)$/.test(
        stats.normalized.errorCode ?? '',
      );
    const unavailableBecauseSmall =
      normalizedStatus === 'unavailable' &&
      eligibilityError &&
      subscribers > 0 &&
      subscribers < TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS;
    const sourceStatus = available
      ? TelegramDataSourceStatus.SUCCESS
      : unavailableBecauseSmall
        ? TelegramDataSourceStatus.SKIPPED
        : TelegramDataSourceStatus.FAILED;
    const unavailableMessage = unavailableBecauseSmall
      ? `Stats are not available yet: Telegram usually opens channel analytics after ${TELEGRAM_BROADCAST_STATS_MIN_SUBSCRIBERS}+ subscribers. Current subscribers: ${subscribers}.`
      : warnings.join('; ') || 'Stats unavailable from this source';
    const points = available
      ? this.extractBroadcastStatsPoints(
          workspaceId,
          channel.id,
          observedAt,
          stats.normalized,
        )
      : [];
    const persisted = await persistBroadcastStatsObservation(
      this.prisma,
      {
        workspaceId,
        channelId,
        expectedTelegramChatId: channel.telegramChatId,
        expectedUsername: channel.username,
        account,
        observedAt,
        available,
        rawStats: stats.raw ?? {},
        normalizedStats: stats.normalized as Prisma.InputJsonValue,
        availableFields: stats.availableFields,
        warnings,
        points,
        ...(!execution && cooldownMs != null
          ? { accountCooldownMs: cooldownMs }
          : {}),
        writeAttribution: (tx) =>
          this.sourceAccessService.recordDataSource(
            {
              workspaceId,
              channelId,
              sourceId: account.id,
              sourceType: TelegramSourceType.MTPROTO,
              dataType: TelegramChannelDataType.STATS,
              status: sourceStatus,
              sourceDisplayName:
                this.telegramChannelAccessService.sourceDisplayName(account),
              errorMessage: available ? null : unavailableMessage,
              metadata: { availableFields: stats.availableFields, warnings },
            },
            tx,
            observedAt,
          ),
      },
      execution,
    );
    if (persisted.accepted && execution?.actorUserId)
      this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
        execution.actorUserId,
        workspaceId,
      );
    const result = {
      source: 'mtproto',
      success: persisted.accepted && persisted.available,
      sourceStatus: persisted.accepted
        ? sourceStatus
        : TelegramDataSourceStatus.SKIPPED,
      normalizedStatus: persisted.accepted
        ? normalizedStatus
        : persisted.reasonCode === 'STALE_OBSERVATION'
          ? 'stale_observation'
          : 'identity_changed',
      snapshot: persisted.snapshot,
      pointsUpserted: persisted.pointsUpserted,
      // Audience snapshots have their own canonical selected section; stats
      // must not append a second observation of the same audience.
      audienceSnapshot: null,
    };
    this.applicationLogger.info({
      level: result.success ? 'info' : 'warn',
      kind: 'integration',
      source: 'TelegramChannelsService',
      event: result.success
        ? 'telegram.broadcast_stats_sync.completed'
        : 'telegram.broadcast_stats_sync.skipped',
      message: result.success
        ? `Broadcast stats synced for channel ${channelId}.`
        : `Broadcast stats unavailable for channel ${channelId}.`,
      workspaceId,
      durationMs: Date.now() - startedAt,
      metadata: {
        channelId,
        sourceAccountId: account.id,
        pointsUpserted: result.pointsUpserted,
        normalizedStatus: result.normalizedStatus,
      },
    });
    return result;
  }

  public extractBroadcastStatsPoints(
    workspaceId: string,
    telegramChannelId: string,
    syncedAt: Date,
    normalizedStats: unknown,
  ) {
    const points: Array<
      BroadcastStatsObservationPoint & {
        workspaceId: string;
        telegramChannelId: string;
        latestSyncedAt: Date;
      }
    > = [];
    for (const [metric, candidate] of Object.entries(
      record(record(normalizedStats)?.graphs) ?? {},
    )) {
      const graph = record(candidate);
      if (graph?.status !== 'available') continue;
      const payload = record(graph.data);
      if (!Array.isArray(payload?.columns)) continue;
      const columns = (payload.columns as unknown[]).filter(
        (column): column is unknown[] => Array.isArray(column),
      );
      const dates = columns.find((column) => column[0] === 'x');
      if (!dates) continue;
      const names = record(payload.names),
        colors = record(payload.colors),
        types = record(payload.types);
      for (const values of columns.filter(
        (column) => typeof column[0] === 'string' && column[0] !== 'x',
      )) {
        const series = values[0] as string;
        for (let index = 1; index < dates.length; index += 1) {
          if (
            typeof dates[index] !== 'number' ||
            typeof values[index] !== 'number'
          )
            continue;
          const timestamp = dates[index] as number,
            value = values[index] as number;
          if (!Number.isFinite(timestamp) || !Number.isFinite(value)) continue;
          const date = new Date(
            timestamp < 100_000_000_000 ? timestamp * 1000 : timestamp,
          );
          if (!Number.isFinite(date.getTime())) continue;
          points.push({
            workspaceId,
            telegramChannelId,
            metric,
            series,
            seriesLabel: text(names?.[series], series),
            color: typeof colors?.[series] === 'string' ? colors[series] : null,
            graphType: text(types?.[series], 'line'),
            date: this.telegramChannelsSupportService.toUtcDay(date),
            value,
            latestSyncedAt: syncedAt,
          });
          if (points.length > MAX_BROADCAST_STATS_OBSERVATION_POINTS)
            throw new BadRequestException(
              'Broadcast statistics point limit exceeded',
            );
        }
      }
    }
    return points;
  }

  async channelStatsSnapshots(userId: string, channelId: string, limit = 20) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.telegramChannelCatalogService.findOne(userId, channelId);
    return this.prisma.telegramChannelStatsSnapshot.findMany({
      where: { workspaceId, telegramChannelId: channelId },
      orderBy: { syncedAt: 'desc' },
      take: Math.max(1, Math.min(100, limit)),
    });
  }
}
