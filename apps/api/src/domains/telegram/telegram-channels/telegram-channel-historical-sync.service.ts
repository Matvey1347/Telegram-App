import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type Prisma,
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramSourceType,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { HistoricalSyncDto } from './dto';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import { TelegramInviteAttributionService } from './telegram-invite-attribution.service';
import { TelegramInviteHistoryService } from './telegram-invite-history.service';
import { TelegramInviteSnapshotStore } from './telegram-invite-snapshot.store';
import { TelegramInviteSyncService } from './telegram-invite-sync.service';
import {
  lockFreshPublicInfoObservation,
  publicInfoObservationClock,
  readPublicInfoObservationIdentity,
  PublicInfoAccountRateLimit,
  type ChannelPendingObservation,
  type PublicInfoAccount,
  type PublicInfoSyncExecution,
} from './telegram-public-info-observation';

import {
  PostMetricsObservation,
  type PostMetricsObservationGuard,
} from './telegram-post-metrics-observation';

type HistoricalPostsExecution = PostMetricsObservationGuard & {
  onChunkCommitted(tx: Prisma.TransactionClient, points: number): Promise<void>;
  onCommitted(tx: Prisma.TransactionClient, points: number): Promise<void>;
};

@Injectable()
export class TelegramChannelHistoricalSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramInviteAttributionService: TelegramInviteAttributionService,
    private readonly telegramInviteSyncService: TelegramInviteSyncService,
    private readonly telegramInviteHistoryService: TelegramInviteHistoryService,
    private readonly telegramInviteSnapshotStore: TelegramInviteSnapshotStore,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
  ) {}

  private readonly defaultPostSyncLimit = 50;

  public async syncPublicChannelInfo(
    workspaceId: string,
    channelId: string,
    account: PublicInfoAccount,
    execution?: PublicInfoSyncExecution,
  ) {
    const channel = await readPublicInfoObservationIdentity(
      this.prisma,
      workspaceId,
      channelId,
    );
    if (
      !channel ||
      account.workspaceId !== workspaceId ||
      (execution &&
        (!execution.allowedAccountIds.has(account.id) ||
          !account.telegramUserId))
    )
      throw new NotFoundException('Telegram channel or source not found');
    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(channel);
    if (!channelReference.telegramChatId && !channelReference.username)
      throw new BadRequestException('Channel must have username or chatId');
    await execution?.beforeRemote(account.id);
    const observedAt = await publicInfoObservationClock(this.prisma);
    const readInfo = async (source: PublicInfoAccount) => {
      try {
        return await this.mtprotoClient.getPublicChannelInfo({
          ...this.telegramChannelAccessService.accountCredentials(source),
          channel: channelReference,
          ...(execution
            ? { readOnly: true, expectedTelegramUserId: source.telegramUserId! }
            : {}),
        });
      } catch (error) {
        const wait = getTelegramFloodWaitSeconds(error);
        if (execution && source.telegramUserId && wait !== null)
          throw new PublicInfoAccountRateLimit(
            source.id,
            source.telegramUserId,
            wait * 1000,
          );
        throw error;
      }
    };
    const info = await readInfo(account);
    const normalizeChatId = (id: string | null | undefined) =>
      this.telegramChannelsSupportService.normalizeChatId(id);
    const username = (value: string | null | undefined) =>
      value?.replace(/^@/, '').toLowerCase() ?? null;
    if (
      info.kind !== 'channel' ||
      !normalizeChatId(info.telegramChatId) ||
      (channel.telegramChatId
        ? normalizeChatId(channel.telegramChatId) !==
          normalizeChatId(info.telegramChatId)
        : !channel.username ||
          username(channel.username) !== username(info.username))
    ) {
      return {
        updated: false as const,
        reasonCode: 'IDENTITY_MISMATCH' as const,
        reason: 'Resolved Telegram entity does not match this channel',
      };
    }
    const contributingAccounts = [account];
    let pendingJoinRequestsSourceId = account.id;
    const needsPhoto = () => !info.photoUrl && !channel.photoUrl;
    if (info.pendingJoinRequestsCount == null || needsPhoto()) {
      const alternatives = (
        await this.sourceAccessService.sourcesForChannel(workspaceId, channelId)
      )
        .filter(
          (source) =>
            source.sourceType === TelegramSourceType.MTPROTO &&
            source.sourceId !== account.id &&
            (!execution || execution.allowedAccountIds.has(source.sourceId)),
        )
        .sort(
          (a, b) =>
            Number(b.permissions.canManageInviteLinks) -
            Number(a.permissions.canManageInviteLinks),
        )
        .slice(0, 2);
      for (const source of alternatives) {
        await execution?.beforeRemote(source.sourceId);
        try {
          const alternate =
            await this.telegramChannelAccessService.connectedAccount(
              workspaceId,
              channelId,
              source.sourceId,
            );
          if (execution && !alternate.telegramUserId) continue;
          const verified = await readInfo(alternate);
          if (
            verified.kind !== 'channel' ||
            normalizeChatId(verified.telegramChatId) !==
              normalizeChatId(info.telegramChatId)
          )
            continue;
          const suppliedPhoto = !info.photoUrl && Boolean(verified.photoUrl);
          const suppliedCount =
            info.pendingJoinRequestsCount == null &&
            verified.pendingJoinRequestsCount != null;
          if (suppliedPhoto || suppliedCount)
            contributingAccounts.push(alternate);
          info.photoUrl ||= verified.photoUrl;
          if (suppliedCount) {
            info.pendingJoinRequestsCount = verified.pendingJoinRequestsCount;
            info.pendingJoinRequestsError = null;
            pendingJoinRequestsSourceId = source.sourceId;
          }
          if (info.pendingJoinRequestsCount != null && !needsPhoto()) break;
        } catch (error) {
          if (error instanceof PublicInfoAccountRateLimit) throw error;
          /* Preserve the original failure and stored counter; never synthesize zero. */
        }
      }
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await execution?.assertLive(
        tx,
        contributingAccounts.map(({ id }) => id),
      );
      if (
        !(await lockFreshPublicInfoObservation(
          tx,
          channel,
          observedAt,
          contributingAccounts,
        ))
      ) {
        return {
          updated: false as const,
          reasonCode: 'STALE_OBSERVATION' as const,
          reason:
            'Channel or source changed while Telegram data was being read',
        };
      }
      const updated = await tx.telegramChannel.update({
        where: {
          id: channelId,
          workspaceId,
          telegramChatId: channel.telegramChatId,
        },
        data: {
          ...this.telegramChannelAccessService.channelIdentityPatch(info),
          ...(channel.telegramChatId
            ? { telegramChatId: channel.telegramChatId }
            : {}),
          lastPublicSyncedAt: observedAt,
          lastEntityResolvedAt: observedAt,
        },
      });
      if (info.isCreator !== undefined || info.adminRights !== undefined) {
        const rawPermissions = {
          isCreator: Boolean(info.isCreator),
          adminRights: info.adminRights ?? null,
          canViewStats: info.canViewStats ?? null,
        };
        const access =
          this.sourceAccessService.normalizeMtprotoPermissions(rawPermissions);
        await this.sourceAccessService.upsertObservedAccess(
          {
            workspaceId,
            channelId,
            sourceId: account.id,
            sourceType: TelegramSourceType.MTPROTO,
            ...access,
            rawPermissions,
          },
          tx,
          observedAt,
        );
      }
      const pendingJoinRequestsVerified = info.pendingJoinRequestsCount != null;
      await this.sourceAccessService.recordDataSource(
        {
          workspaceId,
          channelId,
          sourceId: account.id,
          sourceType: TelegramSourceType.MTPROTO,
          dataType: TelegramChannelDataType.CHANNEL_INFO,
          status: pendingJoinRequestsVerified
            ? TelegramDataSourceStatus.SUCCESS
            : TelegramDataSourceStatus.PARTIAL,
          sourceDisplayName:
            this.telegramChannelAccessService.sourceDisplayName(account),
          metadata: {
            source: 'sync_public_channel_info',
            subscribersCount: updated.currentSubscribersCount,
            pendingJoinRequestsVerified,
            pendingJoinRequestsError: info.pendingJoinRequestsError ?? null,
            pendingJoinRequestsSourceId,
          },
        },
        tx,
        observedAt,
      );
      // Checkpoint rechecks the token/lease after the writes and in the same
      // transaction; it must not revalidate the identity we just established.
      await execution?.onCommitted(tx, {
        pendingJoinRequestsVerified,
        subscribersCount: updated.currentSubscribersCount,
      });
      return {
        updated: true as const,
        pendingJoinRequestsCount: info.pendingJoinRequestsCount ?? null,
        pendingJoinRequestsVerified,
        pendingJoinRequestsError: info.pendingJoinRequestsError ?? null,
        pendingJoinRequestsSourceId,
        title: updated.title,
        subscribersCount: updated.currentSubscribersCount,
        username: updated.username,
      };
    });
    if (result.updated && execution?.actorUserId)
      this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
        execution.actorUserId,
        workspaceId,
      );
    return result;
  }

  /** Read historical daily aggregates with the same ordering fence as post metrics. */
  async syncHistoricalPostsForWorkspace(
    workspaceId: string,
    channelId: string,
    dto: HistoricalSyncDto,
    execution: HistoricalPostsExecution,
  ) {
    const channel = await readPublicInfoObservationIdentity(
      this.prisma,
      workspaceId,
      channelId,
    );
    if (!channel) throw new NotFoundException('Telegram channel not found');
    const account = await this.telegramChannelAccessService.connectedAccount(
      workspaceId,
      channelId,
      dto.telegramUserAccountId,
    );
    const cutoffs =
      await this.telegramChannelCatalogService.getChannelSyncCutoffs(
        workspaceId,
        channelId,
      );
    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(channel);
    const observation = await PostMetricsObservation.begin(
      this.prisma,
      channel,
      account,
      {
        signal: execution.signal,
        expectedChatId: execution.expectedChatId,
        beforeRemote: execution.beforeRemote,
        assertLive: execution.assertLive,
      },
    );
    try {
      const historical = await this.mtprotoClient.getChannelHistorical({
        ...this.telegramChannelAccessService.accountCredentials(account),
        channel: channelReference,
        ...observation.remoteOptions(),
        syncPosts: true,
        syncInviteLinks: false,
        postLimit: dto.postLimit || this.defaultPostSyncLimit,
        postsFrom: cutoffs.postsSyncFrom ?? null,
      });
      return await this.projectHistoricalPosts(
        workspaceId,
        channelId,
        account,
        observation,
        historical.dailyStats,
        execution,
      );
    } catch (error) {
      observation.rethrowRateLimit(error);
      throw error;
    }
  }

  private async projectHistoricalPosts(
    workspaceId: string,
    channelId: string,
    account: PublicInfoAccount,
    observation: PostMetricsObservation,
    dailyStats: Awaited<
      ReturnType<TelegramMtprotoClient['getChannelHistorical']>
    >['dailyStats'],
    execution?: HistoricalPostsExecution,
  ) {
    let points = 0;
    for (let offset = 0; offset < dailyStats.length; offset += 50) {
      const group = dailyStats.slice(offset, offset + 50);
      await observation.run(async (tx) => {
        const existing = await tx.telegramChannelDailyStats.findMany({
          where: {
            telegramChannelId: channelId,
            date: {
              in: group.map((row) => new Date(`${row.date}T00:00:00.000Z`)),
            },
          },
          select: {
            date: true,
            viewsCount: true,
            reactionsCount: true,
            forwardsCount: true,
          },
        });
        const byDate = new Map(
          existing.map((row) => [row.date.toISOString().slice(0, 10), row]),
        );
        for (const row of group) {
          const prior = byDate.get(row.date);
          if (
            prior &&
            prior.viewsCount === row.viewsCount &&
            prior.reactionsCount === row.reactionsCount &&
            prior.forwardsCount === row.forwardsCount
          )
            continue;
          const date = new Date(`${row.date}T00:00:00.000Z`);
          const counters = {
            viewsCount: row.viewsCount,
            reactionsCount: row.reactionsCount,
            forwardsCount: row.forwardsCount,
          };
          await tx.telegramChannelDailyStats.upsert({
            where: {
              telegramChannelId_date: { telegramChannelId: channelId, date },
            },
            create: { telegramChannelId: channelId, date, ...counters },
            update: counters,
          });
        }
        await observation.assertLive(tx);
        await execution?.onChunkCommitted(tx, offset + group.length);
      });
      points += group.length;
    }
    await observation.run(async (tx) => {
      await this.sourceAccessService.recordDataSource(
        {
          workspaceId,
          channelId,
          sourceId: account.id,
          sourceType: TelegramSourceType.MTPROTO,
          dataType: TelegramChannelDataType.POSTS,
          status: TelegramDataSourceStatus.SUCCESS,
          sourceDisplayName:
            this.telegramChannelAccessService.sourceDisplayName(account),
          metadata: { postsUpdated: points },
        },
        tx,
        observation.observedAt,
      );
      if (execution)
        await this.telegramChannelsSupportService.createAudienceSnapshotSafely(
          channelId,
          'sync',
          tx,
        );
      await observation.assertLive(tx);
      await execution?.onCommitted(tx, points);
    });
    return points;
  }

  async syncHistorical(
    userId: string,
    channelId: string,
    dto: HistoricalSyncDto,
    onProgress?: BulkProgressCallback,
    progressStep = { current: 2, total: 8 },
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const channel = await this.telegramChannelCatalogService.findOne(
      userId,
      channelId,
    );
    const account = await this.telegramChannelAccessService.connectedAccount(
      workspaceId,
      channelId,
      dto.telegramUserAccountId,
    );
    const observation = await readPublicInfoObservationIdentity(
      this.prisma,
      workspaceId,
      channelId,
    );
    if (!observation) throw new NotFoundException('Telegram channel not found');
    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(observation);
    if (!channelReference.telegramChatId && !channelReference.username)
      throw new BadRequestException('Channel must have username or chatId');
    const trackedLinks = dto.syncInviteLinks
      ? await this.telegramInviteSyncService.loadTrackedCampaignLinks(
          workspaceId,
          channelId,
        )
      : [];
    const trackedUrls = new Set(trackedLinks.map(({ url }) => url));
    const liveInviteLinkSync = dto.syncInviteLinks
      ? {
          maps: await this.telegramInviteAttributionService.buildInviteAttributionMaps(
            workspaceId,
          ),
          importedCount: 0,
          updatedCount: 0,
          matchedMembersCount: 0,
          unresolvedCreatorsCount: 0,
          affectedCampaignIds: new Set<string>(),
          processedUrls: new Set<string>(),
          syncedAt: new Date(),
          persistedLinksById: new Map<
            string,
            {
              id: string;
              telegramChannelId: string;
              adCampaignId: string | null;
              joinedCount: number | null;
              requestedCount: number | null;
              isRevoked: boolean;
            }
          >(),
        }
      : null;
    const postObservation = dto.syncPosts
      ? await PostMetricsObservation.begin(this.prisma, observation, account)
      : null;
    const observedAt = await publicInfoObservationClock(this.prisma);
    const historical = await this.mtprotoClient.getChannelHistorical({
      ...this.telegramChannelAccessService.accountCredentials(account),
      channel: channelReference,
      syncPosts: dto.syncPosts === true,
      syncInviteLinks: dto.syncInviteLinks === true,
      postLimit: dto.postLimit || this.defaultPostSyncLimit,
      postsFrom: channel.postsSyncFrom ?? null,
      inviteLinksCreatedFrom: channel.inviteLinksSyncFrom ?? null,
      onInviteLinksProgress: async (item) => {
        await this.telegramChannelsSupportService.notifyInviteLinksProgress(
          onProgress,
          progressStep.current,
          progressStep.total,
          item,
        );
      },
      onInviteLinkLoaded: liveInviteLinkSync
        ? async (link, loadedCount, expectedTotal, warnings) => {
            if (liveInviteLinkSync.processedUrls.has(link.url)) return;
            liveInviteLinkSync.processedUrls.add(link.url);
            if (trackedUrls.has(link.url)) {
              liveInviteLinkSync.updatedCount += 1;
              return;
            }
            const persisted =
              await this.telegramInviteSyncService.persistInviteLinkFromRemote({
                workspaceId,
                channelId,
                link,
                maps: liveInviteLinkSync.maps,
                processedCount: loadedCount,
                totalLinks: Math.max(expectedTotal, loadedCount),
                warnings,
                onProgress,
                progressStep,
              });
            if (persisted.matchedMember)
              liveInviteLinkSync.matchedMembersCount += 1;
            if (persisted.unresolved) {
              liveInviteLinkSync.unresolvedCreatorsCount += 1;
            }
            if (persisted.existing) {
              liveInviteLinkSync.updatedCount += 1;
              if (persisted.existing.adCampaignId) {
                liveInviteLinkSync.affectedCampaignIds.add(
                  persisted.existing.adCampaignId,
                );
              }
            } else {
              liveInviteLinkSync.importedCount += 1;
            }
            if (persisted.upserted.adCampaignId) {
              liveInviteLinkSync.affectedCampaignIds.add(
                persisted.upserted.adCampaignId,
              );
            }
            if (
              persisted.joinedObservation != null ||
              persisted.requestedObservation != null
            )
              liveInviteLinkSync.persistedLinksById.set(persisted.upserted.id, {
                id: persisted.upserted.id,
                telegramChannelId: persisted.upserted.telegramChannelId,
                adCampaignId: persisted.upserted.adCampaignId ?? null,
                joinedCount: persisted.joinedObservation,
                requestedCount: persisted.requestedObservation,
                isRevoked: Boolean(persisted.upserted.isRevoked),
              });
          }
        : undefined,
    });
    await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
      onProgress,
      progressStep.current,
      progressStep.total,
      'Telegram history loaded, saving channel details',
    );
    let channelObservation: ChannelPendingObservation | null = {
      updatedAt: observation.updatedAt,
      telegramChatId: observation.telegramChatId,
      pendingJoinRequestsCount: observation.pendingJoinRequestsCount,
    };
    if (historical.channel) {
      const updated =
        await this.telegramChannelAccessService.persistResolvedChannelIdentity(
          workspaceId,
          channelId,
          historical.channel,
          { identity: observation, observedAt, account },
        );
      channelObservation = updated
        ? {
            updatedAt: updated.updatedAt,
            telegramChatId: updated.telegramChatId,
            pendingJoinRequestsCount: updated.pendingJoinRequestsCount,
          }
        : null;
    }
    let imported = 0;
    let updated = 0;
    let inviteResult: Awaited<
      ReturnType<TelegramInviteSyncService['syncChannelInviteLinks']>
    > | null = null;
    if (dto.syncInviteLinks) {
      await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
        onProgress,
        progressStep.current,
        progressStep.total,
        'Matching invite link creators and saving invite links',
      );
      const remote = historical?.inviteLinksDetailed
        ? {
            scope: historical.inviteLinksScope ?? 'ALL_ADMINS',
            expectedTotalLinks: historical.inviteLinksExpectedTotal ?? null,
            pendingJoinRequestsCount: historical.pendingJoinRequestsCount,
            admins: [],
            links: historical.inviteLinksDetailed,
            warnings: historical.inviteLinkWarnings ?? [],
          }
        : null;
      if (remote && liveInviteLinkSync) {
        for (const [index, link] of remote.links.entries()) {
          if (liveInviteLinkSync.processedUrls.has(link.url)) continue;
          liveInviteLinkSync.processedUrls.add(link.url);
          if (trackedUrls.has(link.url)) {
            liveInviteLinkSync.updatedCount += 1;
            continue;
          }
          const persisted =
            await this.telegramInviteSyncService.persistInviteLinkFromRemote({
              workspaceId,
              channelId,
              link,
              maps: liveInviteLinkSync.maps,
              processedCount: index + 1,
              totalLinks: remote.links.length,
              warnings: remote.warnings,
              onProgress,
              progressStep,
            });
          if (persisted.matchedMember)
            liveInviteLinkSync.matchedMembersCount += 1;
          if (persisted.unresolved) {
            liveInviteLinkSync.unresolvedCreatorsCount += 1;
          }
          if (persisted.existing) {
            liveInviteLinkSync.updatedCount += 1;
            if (persisted.existing.adCampaignId) {
              liveInviteLinkSync.affectedCampaignIds.add(
                persisted.existing.adCampaignId,
              );
            }
          } else {
            liveInviteLinkSync.importedCount += 1;
          }
          if (persisted.upserted.adCampaignId) {
            liveInviteLinkSync.affectedCampaignIds.add(
              persisted.upserted.adCampaignId,
            );
          }
          if (
            persisted.joinedObservation != null ||
            persisted.requestedObservation != null
          )
            liveInviteLinkSync.persistedLinksById.set(persisted.upserted.id, {
              id: persisted.upserted.id,
              telegramChannelId: persisted.upserted.telegramChannelId,
              adCampaignId: persisted.upserted.adCampaignId ?? null,
              joinedCount: persisted.joinedObservation,
              requestedCount: persisted.requestedObservation,
              isRevoked: Boolean(persisted.upserted.isRevoked),
            });
        }
        await this.telegramInviteSnapshotStore.persistInviteLinkSnapshots({
          workspaceId,
          channelId,
          syncedAt: liveInviteLinkSync.syncedAt,
          links: Array.from(liveInviteLinkSync.persistedLinksById.values()),
        });
        inviteResult =
          await this.telegramInviteSyncService.finalizeInviteLinkSync({
            workspaceId,
            channelId,
            account,
            channelReference,
            trackedLinks,
            channelObservation,
            remote,
            importedCount: liveInviteLinkSync.importedCount,
            updatedCount: liveInviteLinkSync.updatedCount,
            matchedMembersCount: liveInviteLinkSync.matchedMembersCount,
            unresolvedCreatorsCount: liveInviteLinkSync.unresolvedCreatorsCount,
            affectedCampaignIds: liveInviteLinkSync.affectedCampaignIds,
            onProgress,
            progressStep,
          });
      } else {
        inviteResult =
          await this.telegramInviteSyncService.syncChannelInviteLinks({
            workspaceId,
            channelId,
            account,
            channelReference,
            prefetchedRemote: remote,
            channelObservation,
            onProgress,
            progressStep,
          });
      }
      imported = inviteResult.imported;
      updated = inviteResult.updated;
    }
    let postsUpdated = 0;
    if (dto.syncPosts) {
      await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
        onProgress,
        progressStep.current,
        progressStep.total,
        `Updating ${historical.dailyStats?.length ?? 0} historical daily stats`,
      );
      if (postObservation)
        postsUpdated = await this.projectHistoricalPosts(
          workspaceId,
          channelId,
          account,
          postObservation,
          historical.dailyStats ?? [],
        );
    }
    const audienceSnapshot =
      dto.syncPosts || dto.syncInviteLinks
        ? await this.telegramChannelsSupportService.createAudienceSnapshotSafely(
            channelId,
            'sync',
          )
        : null;
    const result = {
      message: 'Historical MTProto sync completed',
      source: 'mtproto',
      ...this.telegramChannelCatalogService.syncCutoffMetadata(channel),
      imported,
      updated,
      postsUpdated,
      inviteLinksScope:
        inviteResult?.scope ?? historical?.inviteLinksScope ?? null,
      inviteLinksExpectedTotal:
        inviteResult?.expectedTotalLinks ??
        historical?.inviteLinksExpectedTotal ??
        null,
      inviteLinksFetchedTotal:
        inviteResult?.fetchedTotalLinks ??
        historical?.inviteLinksDetailed?.length ??
        0,
      inviteLinksMissingTotal:
        inviteResult?.missingTotalLinks ??
        Math.max(
          0,
          (historical?.inviteLinksExpectedTotal ?? 0) -
            (historical?.inviteLinksDetailed?.length ?? 0),
        ),
      inviteLinkWarnings:
        inviteResult?.warnings ?? historical?.inviteLinkWarnings ?? [],
      audienceSnapshot,
    };
    this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
      userId,
      workspaceId,
    );
    return result;
  }
}
