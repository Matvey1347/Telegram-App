import type { ChannelPendingObservation } from './telegram-public-info-observation';
import { Injectable } from '@nestjs/common';
import {
  type Prisma,
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramSourceType,
  TelegramUserAccountStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  TelegramMtprotoClient,
  type TelegramInviteLinksResult,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import { TelegramInviteAttributionService } from './telegram-invite-attribution.service';
import { TelegramInviteCampaignService } from './telegram-invite-campaign.service';
import { TelegramInviteHistoryService } from './telegram-invite-history.service';
import { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';
import { loadTrackedPromotionLinks } from './telegram-invite-tracked-promotions';
import { TelegramInviteSnapshotStore } from './telegram-invite-snapshot.store';

import {
  ChannelReadObservation,
  type ChannelReadObservationGuard,
} from './telegram-channel-read-observation';
import { syncInviteLinksForWorkspace } from './telegram-invite-sync-observation';

import {
  projectInviteLink,
  type InviteLinkProjectionParams,
} from './telegram-invite-link-projection';

export type InviteSyncProgress = {
  processedLinks: number;
  importedLinks: number;
  updatedLinks: number;
  missingLinks?: number | null;
};
export type InviteSyncExecution = ChannelReadObservationGuard & {
  createdFrom?: Date | null;
  onChunkCommitted(
    tx: Prisma.TransactionClient,
    progress: InviteSyncProgress,
  ): Promise<void>;
  onCommitted(
    tx: Prisma.TransactionClient,
    progress: InviteSyncProgress,
    partial: boolean,
  ): Promise<void>;
};

@Injectable()
export class TelegramInviteSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly telegramInviteAttributionService: TelegramInviteAttributionService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramInviteHistoryService: TelegramInviteHistoryService,
    private readonly telegramInvitePersistenceService: TelegramInvitePersistenceService,
    private readonly telegramInviteCampaignService: TelegramInviteCampaignService,
    private readonly telegramInviteSnapshotStore: TelegramInviteSnapshotStore,
  ) {}

  public async persistInviteLinkFromRemote(params: InviteLinkProjectionParams) {
    const project = (tx?: Prisma.TransactionClient) =>
      projectInviteLink(
        this.prisma,
        this.telegramInvitePersistenceService,
        this.telegramChannelsSupportService,
        { ...params, ...(tx && { tx }) },
      );
    if (!params.tx && params.observedAt)
      return this.prisma.$transaction((tx) => project(tx));
    return project(params.tx);
  }

  async recordSingleInviteObservation(
    workspaceId: string,
    channelId: string,
    observation: Awaited<
      ReturnType<TelegramInviteSyncService['persistInviteLinkFromRemote']>
    >,
    tx?: Prisma.TransactionClient,
  ) {
    if (
      observation.joinedObservation == null &&
      observation.requestedObservation == null
    )
      return;
    const link = observation.upserted;
    await this.telegramInviteSnapshotStore.persistInviteLinkSnapshots(
      {
        workspaceId,
        channelId,
        syncedAt: observation.observedAt,
        links: [
          {
            id: link.id,
            telegramChannelId: channelId,
            adCampaignId: link.adCampaignId,
            joinedCount: observation.joinedObservation,
            requestedCount: observation.requestedObservation,
            isRevoked: link.isRevoked,
          },
        ],
      },
      ...(tx ? ([tx] as const) : []),
    );
  }

  public async finalizeInviteLinkSync(params: {
    workspaceId: string;
    channelId: string;
    account: Parameters<
      TelegramInviteSyncService['syncChannelInviteLinks']
    >[0]['account'];
    trackedLinksRefreshed?: boolean;
    campaignsAlreadyRecalculated?: boolean;
    trackedLinks?: Awaited<
      ReturnType<TelegramInviteSyncService['loadTrackedCampaignLinks']>
    >;
    channelReference?: Parameters<
      TelegramInviteSyncService['syncChannelInviteLinks']
    >[0]['channelReference'];
    remote: TelegramInviteLinksResult;
    channelObservation: ChannelPendingObservation | null;
    importedCount: number;
    updatedCount: number;
    matchedMembersCount: number;
    unresolvedCreatorsCount: number;
    affectedCampaignIds: Set<string>;
    onProgress?: BulkProgressCallback;
    progressStep: { current: number; total: number };
    observation?: ChannelReadObservation;
    afterTracked?: (tx: Prisma.TransactionClient) => Promise<void>;
    onFinal?: (
      tx: Prisma.TransactionClient,
      missing: number | null,
      partial: boolean,
    ) => Promise<void>;
  }) {
    if (params.channelReference && !params.trackedLinksRefreshed)
      await this.refreshTrackedCampaignLinks({
        ...params,
        channelReference: params.channelReference,
      });
    const campaignIds = params.campaignsAlreadyRecalculated
      ? []
      : [...params.affectedCampaignIds];
    if (campaignIds.length) {
      await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
        params.onProgress,
        params.progressStep.current,
        params.progressStep.total,
        `Recalculating metrics for ${campaignIds.length} affected campaigns`,
      );
    }
    for (const [index, campaignId] of campaignIds.entries()) {
      if (params.observation)
        await params.observation.run(async (tx) => {
          await this.telegramInviteCampaignService.recalculateCampaignMetricsById(
            campaignId,
            tx,
          );
          await params.observation!.assertLive(tx);
        });
      else
        await this.telegramInviteCampaignService.recalculateCampaignMetricsById(
          campaignId,
        );
      const processedCampaigns = index + 1;
      if (
        processedCampaigns === campaignIds.length ||
        processedCampaigns === 1 ||
        processedCampaigns % 10 === 0
      ) {
        await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
          params.onProgress,
          params.progressStep.current,
          params.progressStep.total,
          `Recalculated ${processedCampaigns}/${campaignIds.length} affected campaigns`,
        );
      }
    }

    const finalize = async (tx?: Prisma.TransactionClient) => {
      if (tx) await params.observation?.assertLive(tx);
      const db = tx ?? this.prisma;
      const completeCounters =
        !params.observation?.execution ||
        (params.remote.pendingJoinRequestsCount != null &&
          params.remote.links.every(
            (link) =>
              link.usageObserved !== false && link.requestedObserved !== false,
          ));
      const status =
        params.remote.scope === 'ALL_ADMINS' &&
        completeCounters &&
        params.remote.expectedTotalLinks != null
          ? TelegramDataSourceStatus.SUCCESS
          : TelegramDataSourceStatus.PARTIAL;
      const fetchedTotalLinks = params.remote.links.length;
      const missingTotalLinks =
        params.remote.expectedTotalLinks == null
          ? null
          : Math.max(0, params.remote.expectedTotalLinks - fetchedTotalLinks);
      // Invite requested counters are link-specific and may omit revoked/deleted
      // links or pending metadata. They must never overwrite the channel queue.
      const pendingJoinRequestsCount = params.remote.pendingJoinRequestsCount;
      if (
        params.channelObservation &&
        typeof pendingJoinRequestsCount === 'number' &&
        Number.isInteger(pendingJoinRequestsCount) &&
        pendingJoinRequestsCount >= 0
      ) {
        const pendingRequestsUpdate = await db.telegramChannel.updateMany({
          where: {
            id: params.channelId,
            workspaceId: params.workspaceId,
            isActive: true,
            archivedAt: null,
            updatedAt: params.channelObservation.updatedAt,
            telegramChatId: params.channelObservation.telegramChatId,
            AND: [
              {
                pendingJoinRequestsCount:
                  params.channelObservation.pendingJoinRequestsCount,
              },
              { pendingJoinRequestsCount: { not: pendingJoinRequestsCount } },
            ],
          },
          data: { pendingJoinRequestsCount },
        });
        // Store a comparable audience point only when the pending-request value
        // actually changed; this keeps the rolling request delta useful without
        // creating idle snapshots on every invite-link sync.
        if ((pendingRequestsUpdate?.count ?? 0) > 0) {
          await this.telegramChannelsSupportService.createAudienceSnapshotSafely(
            params.channelId,
            'invite-links',
            ...(tx ? ([tx] as const) : []),
          );
        }
      }
      const sourceRecord: Parameters<
        TelegramSourceAccessService['recordDataSource']
      >[0] = {
        workspaceId: params.workspaceId,
        channelId: params.channelId,
        sourceId: params.account.id,
        sourceType: TelegramSourceType.MTPROTO,
        dataType: TelegramChannelDataType.INVITE_LINKS,
        status,
        errorMessage:
          status === TelegramDataSourceStatus.PARTIAL
            ? 'Telegram invite visibility is partial. Previously known links are retained.'
            : null,
        sourceDisplayName: this.telegramChannelAccessService.sourceDisplayName(
          params.account,
        ),
        metadata: {
          scope: params.remote.scope,
          adminsCount: params.remote.admins.length,
          expectedTotalLinks: params.remote.expectedTotalLinks,
          fetchedTotalLinks,
          missingTotalLinks,
          activeLinksCount: params.remote.links.filter((link) => !link.revoked)
            .length,
          revokedLinksCount: params.remote.links.filter((link) => link.revoked)
            .length,
          importedCount: params.importedCount,
          updatedCount: params.updatedCount,
          matchedMembersCount: params.matchedMembersCount,
          unresolvedCreatorsCount: params.unresolvedCreatorsCount,
          warnings: params.remote.warnings,
        },
      };
      if (tx)
        await this.sourceAccessService.recordDataSource(
          sourceRecord,
          tx,
          params.observation?.observedAt,
        );
      else await this.sourceAccessService.recordDataSource(sourceRecord);
      if (tx && params.observation) {
        await params.observation.assertLive(tx);
        await params.onFinal?.(
          tx,
          missingTotalLinks,
          status === TelegramDataSourceStatus.PARTIAL,
        );
      }

      return {
        imported: params.importedCount,
        updated: params.updatedCount,
        scope: params.remote.scope,
        expectedTotalLinks: params.remote.expectedTotalLinks,
        fetchedTotalLinks,
        missingTotalLinks,
        warnings: params.remote.warnings,
      };
    };
    return params.observation ? params.observation.run(finalize) : finalize();
  }

  async loadTrackedCampaignLinks(workspaceId: string, channelId: string) {
    const promotionLinks = await loadTrackedPromotionLinks(
      this.prisma,
      workspaceId,
      channelId,
    );
    const promotionIds = [...(promotionLinks.get(channelId) ?? [])];
    return this.prisma.telegramInviteLink.findMany({
      where: {
        workspaceId: workspaceId,
        telegramChannelId: channelId,
        isRevoked: false,
        OR: [
          { adCampaign: { endedAt: null } },
          { id: { in: promotionIds } },
          {
            mutualPromotionParticipants: {
              some: { folder: { status: { notIn: ['DRAFT', 'CANCELLED'] } } },
            },
          },
          {
            botRequestTrackingCampaigns: {
              some: { adCampaign: { endedAt: null } },
            },
          },
        ],
      },
      orderBy: [
        { requestedObservedAt: { sort: 'asc', nulls: 'first' } },
        { id: 'asc' },
      ],
      select: {
        url: true,
        adCampaignId: true,
        name: true,
        creatorTelegramUserId: true,
        creatorUsername: true,
        creatorFirstName: true,
        creatorLastName: true,
        creatorPhotoUrl: true,
        telegramCreatedAt: true,
        expireDate: true,
        memberLimit: true,
        createsJoinRequest: true,
      },
    });
  }

  private async refreshTrackedCampaignLinks(
    params: Parameters<
      TelegramInviteSyncService['finalizeInviteLinkSync']
    >[0] & {
      channelReference: NonNullable<
        Parameters<
          TelegramInviteSyncService['finalizeInviteLinkSync']
        >[0]['channelReference']
      >;
    },
  ) {
    const tracked =
      params.trackedLinks ??
      (await this.loadTrackedCampaignLinks(
        params.workspaceId,
        params.channelId,
      ));
    if (!tracked.length) return new Set<string>();
    const maps =
      await this.telegramInviteAttributionService.buildInviteAttributionMaps(
        params.workspaceId,
      );
    let alternatives: ReturnType<typeof loadAlternatives> | undefined;
    const loadAlternatives = () =>
      this.prisma.telegramUserAccountIntegration.findMany({
        where: {
          workspaceId: params.workspaceId,
          isActive: true,
          status: TelegramUserAccountStatus.connected,
          sessionEncrypted: { not: null },
          id: { not: params.account.id },
        },
      });
    const remoteIndex = params.observation?.execution
      ? new Map(params.remote.links.map((link, index) => [link.url, index]))
      : null;
    let incompleteCount = 0;
    for (const stored of tracked) {
      const { url } = stored;
      const knownInvite = stored.creatorTelegramUserId
        ? {
            url,
            title: stored.name,
            telegramCreatorUserId: stored.creatorTelegramUserId,
            creatorUsername: stored.creatorUsername,
            creatorFirstName: stored.creatorFirstName,
            creatorLastName: stored.creatorLastName,
            creatorPhotoUrl: stored.creatorPhotoUrl,
            createdAt: stored.telegramCreatedAt,
            startDate: null,
            expireDate: stored.expireDate,
            usageLimit: stored.memberLimit,
            requestNeeded: stored.createsJoinRequest !== false,
            permanent: false,
            revoked: false,
          }
        : undefined;
      let detail:
        | Awaited<ReturnType<TelegramMtprotoClient['getChannelInviteLink']>>
        | undefined;
      const read = async (account: typeof params.account) => {
        await params.observation?.beforeRemote();
        try {
          const result = await this.mtprotoClient.getChannelInviteLink({
            ...this.telegramChannelAccessService.accountCredentials(account),
            channel: params.channelReference,
            inviteLink: url,
            preferLivePending: true,
            knownInvite,
            ...params.observation?.remoteOptions(),
          });
          detail = {
            ...result,
            ...(result.usageObserved === false &&
            detail?.usageObserved !== false &&
            detail
              ? { usage: detail.usage, usageObserved: true }
              : {}),
            ...(result.requestedObserved === false &&
            detail?.requestedObserved !== false &&
            detail
              ? { requested: detail.requested, requestedObserved: true }
              : {}),
          };
          return (
            detail.usageObserved !== false && detail.requestedObserved !== false
          );
        } catch (error) {
          params.observation?.rethrowRateLimit(error);
          if (params.observation?.execution?.signal?.aborted) throw error;
          return false;
        }
      };
      if (!(await read(params.account)) && !params.observation?.execution) {
        const accounts = await (alternatives ??= loadAlternatives());
        const ordered = [...accounts].sort(
          (a, b) =>
            Number(b.telegramUserId === stored.creatorTelegramUserId) -
            Number(a.telegramUserId === stored.creatorTelegramUserId),
        );
        for (const account of ordered) {
          if (await read(account)) break;
        }
      }
      if (
        !detail ||
        detail.usageObserved === false ||
        detail.requestedObserved === false
      )
        incompleteCount += 1;
      const remotePosition = remoteIndex?.get(url);
      if (detail && remotePosition !== undefined)
        params.remote.links[remotePosition] = detail;
      const commit = async (tx?: Prisma.TransactionClient) => {
        const db = tx ?? this.prisma;
        if (!detail) {
          await db.telegramInviteLink.updateMany({
            where: {
              workspaceId: params.workspaceId,
              telegramChannelId: params.channelId,
              url,
              OR: [
                { joinedObserved: true },
                { joinedObserved: null },
                { requestedObserved: true },
                { requestedObserved: null },
              ],
              ...(params.observation && {
                AND: [
                  {
                    OR: [
                      { remoteObservedAt: null },
                      {
                        remoteObservedAt: {
                          lte: params.observation.observedAt,
                        },
                      },
                    ],
                  },
                ],
              }),
            },
            data: {
              joinedObserved: false,
              requestedObserved: false,
              ...(params.observation && {
                remoteObservedAt: params.observation.observedAt,
              }),
            },
          });
        } else {
          const persisted = await this.persistInviteLinkFromRemote({
            workspaceId: params.workspaceId,
            channelId: params.channelId,
            maps,
            link: detail,
            observedAt: params.observation?.observedAt,
            tx,
            processedCount: 1,
            totalLinks: 1,
            warnings: [],
            progressStep: params.progressStep,
          });
          await this.recordSingleInviteObservation(
            params.workspaceId,
            params.channelId,
            persisted,
            ...(tx ? ([tx] as const) : []),
          );
          if (persisted.upserted.adCampaignId) {
            params.affectedCampaignIds.add(persisted.upserted.adCampaignId);
            if (tx)
              await this.telegramInviteCampaignService.recalculateCampaignMetricsById(
                persisted.upserted.adCampaignId,
                tx,
              );
          }
        }
        if (tx && params.observation) {
          await params.observation.assertLive(tx);
          await params.afterTracked?.(tx);
        }
      };
      if (params.observation) await params.observation.run(commit);
      else await commit();
    }
    if (incompleteCount) {
      params.remote.scope = 'PARTIAL_ADMINS';
      params.remote.warnings.push(
        `Live counters could not be confirmed for ${incompleteCount} tracked promotion or campaign invite links.`,
      );
    }
    return new Set(tracked.map(({ url }) => url));
  }

  async syncInviteLinksForWorkspace(
    workspaceId: string,
    channelId: string,
    accountId: string,
    execution: InviteSyncExecution,
  ) {
    return syncInviteLinksForWorkspace(
      this,
      this.prisma,
      this.telegramChannelAccessService,
      workspaceId,
      channelId,
      accountId,
      execution,
    );
  }

  public async syncChannelInviteLinks(params: {
    workspaceId: string;
    channelId: string;
    account: {
      id: string;
      label: string;
      username: string | null;
      firstName: string | null;
      phoneMasked?: string | null;
      apiId: string;
      apiHashEncrypted: string;
      apiHashIv: string;
      apiHashAuthTag: string;
      sessionEncrypted: string | null;
      sessionIv: string | null;
      sessionAuthTag: string | null;
    };
    channelReference: {
      username?: string | null;
      telegramChatId?: string | null;
      inviteLink?: string | null;
      telegramAccessHash?: string | null;
    };
    prefetchedRemote?: TelegramInviteLinksResult | null;
    channelObservation: ChannelPendingObservation | null;
    onProgress?: BulkProgressCallback;
    progressStep?: { current: number; total: number };
    observation?: ChannelReadObservation;
    execution?: InviteSyncExecution;
    createdFrom?: Date | null;
  }) {
    await params.observation?.beforeRemote();
    const remote =
      params.prefetchedRemote ??
      (await this.mtprotoClient.getAllChannelInviteLinks({
        ...this.telegramChannelAccessService.accountCredentials(params.account),
        channel: params.channelReference,
        ...params.observation?.remoteOptions(),
        ...(params.createdFrom && { createdFrom: params.createdFrom }),
      }));
    const progressStep = params.progressStep ?? { current: 2, total: 8 };
    const maps =
      await this.telegramInviteAttributionService.buildInviteAttributionMaps(
        params.workspaceId,
      );
    let importedCount = 0;
    let updatedCount = 0;
    let matchedMembersCount = 0;
    let unresolvedCreatorsCount = 0;
    const affectedCampaignIds = new Set<string>();
    type PersistedLink = {
      id: string;
      telegramChannelId: string;
      adCampaignId: string | null;
      joinedCount: number | null;
      requestedCount: number | null;
      isRevoked: boolean;
    };
    const syncedAt = params.observation?.observedAt ?? new Date();
    let processedLinks = 0;
    const progress = (): InviteSyncProgress => ({
      processedLinks,
      importedLinks: importedCount,
      updatedLinks: updatedCount,
    });
    const totalLinks = remote.links.length;
    const refreshedUrls = await this.refreshTrackedCampaignLinks({
      ...params,
      remote,
      importedCount,
      updatedCount,
      matchedMembersCount,
      unresolvedCreatorsCount,
      affectedCampaignIds,
      progressStep,
      afterTracked: async (tx) => {
        processedLinks += 1;
        await params.execution?.onChunkCommitted(tx, progress());
      },
    });

    await this.telegramChannelsSupportService.notifyInviteLinksProgress(
      params.onProgress,
      progressStep.current,
      progressStep.total,
      {
        phase: 'saving_invite_links',
        message:
          totalLinks > 0
            ? `Saving invite links 0/${totalLinks}`
            : 'Saving invite links',
        stageCurrent: 0,
        stageTotal: totalLinks,
        warnings: remote.warnings,
      },
    );

    const persistBatch = async (
      links: typeof remote.links,
      offset: number,
      tx?: Prisma.TransactionClient,
    ) => {
      const persistedLinks: PersistedLink[] = [];
      const batchCampaignIds = new Set<string>();
      for (const [index, link] of links.entries()) {
        if (refreshedUrls.has(link.url)) {
          updatedCount += 1;
          continue;
        }
        const persisted = await this.persistInviteLinkFromRemote({
          workspaceId: params.workspaceId,
          channelId: params.channelId,
          link,
          maps,
          processedCount: offset + index + 1,
          totalLinks,
          warnings: remote.warnings,
          onProgress: params.onProgress,
          progressStep,
          tx,
          observedAt: params.observation?.observedAt,
        });
        processedLinks += 1;
        if (persisted.matchedMember) matchedMembersCount += 1;
        if (persisted.unresolved) unresolvedCreatorsCount += 1;
        if (persisted.existing) {
          updatedCount += 1;
          if (persisted.existing.adCampaignId)
            batchCampaignIds.add(persisted.existing.adCampaignId);
        } else importedCount += 1;
        if (persisted.upserted.adCampaignId)
          batchCampaignIds.add(persisted.upserted.adCampaignId);
        if (
          persisted.joinedObservation != null ||
          persisted.requestedObservation != null
        )
          persistedLinks.push({
            id: persisted.upserted.id,
            telegramChannelId: persisted.upserted.telegramChannelId,
            adCampaignId: persisted.upserted.adCampaignId ?? null,
            joinedCount: persisted.joinedObservation,
            requestedCount: persisted.requestedObservation,
            isRevoked: persisted.upserted.isRevoked,
          });
      }
      await this.telegramInviteSnapshotStore.persistInviteLinkSnapshots(
        {
          workspaceId: params.workspaceId,
          channelId: params.channelId,
          syncedAt,
          links: persistedLinks,
        },
        ...(tx ? ([tx] as const) : []),
      );
      for (const campaignId of batchCampaignIds) {
        affectedCampaignIds.add(campaignId);
        if (tx)
          await this.telegramInviteCampaignService.recalculateCampaignMetricsById(
            campaignId,
            tx,
          );
      }
      if (tx && params.observation) {
        await params.observation.assertLive(tx);
        await params.execution?.onChunkCommitted(tx, progress());
      }
    };
    if (params.observation) {
      for (let offset = 0; offset < remote.links.length; offset += 50)
        await params.observation.run((tx) =>
          persistBatch(remote.links.slice(offset, offset + 50), offset, tx),
        );
    } else await persistBatch(remote.links, 0);

    return this.finalizeInviteLinkSync({
      trackedLinksRefreshed: true,
      campaignsAlreadyRecalculated: Boolean(params.observation),
      workspaceId: params.workspaceId,
      channelId: params.channelId,
      account: params.account,
      channelReference: params.channelReference,
      channelObservation: params.channelObservation,
      remote,
      importedCount,
      updatedCount,
      matchedMembersCount,
      unresolvedCreatorsCount,
      affectedCampaignIds,
      onProgress: params.onProgress,
      progressStep,
      observation: params.observation,
      onFinal: (tx, missingLinks, partial) =>
        params.execution?.onCommitted(
          tx,
          { ...progress(), missingLinks },
          partial,
        ) ?? Promise.resolve(),
    });
  }
}
