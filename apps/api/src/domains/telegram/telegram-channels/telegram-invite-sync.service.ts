import { Injectable } from '@nestjs/common';
import {
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramInviteLinkCreatorMatchSource,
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
import type { PublishingInviteReaders } from './publishing-invite-readers';
import { TelegramInviteAttributionService } from './telegram-invite-attribution.service';
import { TelegramInviteCampaignService } from './telegram-invite-campaign.service';
import { TelegramInviteHistoryService } from './telegram-invite-history.service';
import { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';
import { remoteInviteLinkPayload } from './telegram-invite-remote-payload';
import { loadTrackedPromotionLinks } from './telegram-invite-tracked-promotions';
import { TelegramInviteSnapshotStore } from './telegram-invite-snapshot.store';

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

  private readonly inviteLinkSyncExistingSelect = {
    id: true,
    name: true,
    createdBy: true,
    adCampaignId: true,
    peakAttributedCount: true,
    joinedCount: true,
    requestedCount: true,
    creatorTelegramUserId: true,
    joinedObservedAt: true,
    requestedObservedAt: true,
  } as const;

  public async persistInviteLinkFromRemote(params: {
    workspaceId: string;
    channelId: string;
    link: TelegramInviteLinksResult['links'][number];
    maps: Awaited<
      ReturnType<TelegramInviteAttributionService['buildInviteAttributionMaps']>
    >;
    processedCount: number;
    totalLinks: number;
    warnings: string[];
    onProgress?: BulkProgressCallback;
    progressStep: { current: number; total: number };
    /** The reader did not ask for photos, so a missing one means nothing. */
    keepCreatorPhoto?: boolean;
  }) {
    const existing = await this.prisma.telegramInviteLink.findUnique({
      where: {
        workspaceId_telegramChannelId_url: {
          workspaceId: params.workspaceId,
          telegramChannelId: params.channelId,
          url: params.link.url,
        },
      },
      select: this.inviteLinkSyncExistingSelect,
    });
    const joinedObserved = params.link.usageObserved !== false;
    const requestedObserved = params.link.requestedObserved !== false;
    const observedAt = new Date();
    const preserveCreator = existing?.creatorTelegramUserId === params.link.telegramCreatorUserId &&
      !params.link.creatorUsername && !params.link.creatorFirstName && !params.link.creatorLastName && !params.link.creatorPhotoUrl;
    const { attribution, payload } = remoteInviteLinkPayload({
      link: params.link, maps: params.maps, existing, observedAt,
    });

    const upserted =
      await this.telegramInvitePersistenceService.upsertInviteLinkWithRequestedCountFallback(
        {
          workspaceId: params.workspaceId,
          channelId: params.channelId,
          url: params.link.url,
          existingId: existing?.id,
          create: {
            workspaceId: params.workspaceId,
            telegramChannelId: params.channelId,
            url: params.link.url,
            ...payload,
          },
          update: {
            ...payload,
            ...(params.keepCreatorPhoto ? { creatorPhotoUrl: undefined } : {}),
            ...(preserveCreator ? {
              creatorUsername: undefined, creatorFirstName: undefined,
              creatorLastName: undefined, creatorPhotoUrl: undefined,
              creatorMemberId: undefined, creatorMatchSource: undefined,
            } : {}),
            ...(params.link.usageObserved === false ? { joinedCount: undefined } : {}),
            ...(params.link.requestedObserved === false ? { requestedCount: undefined } : {}),
          },
        },
      );

    await this.telegramChannelsSupportService.notifyInviteLinksProgress(
      params.onProgress,
      params.progressStep.current,
      params.progressStep.total,
      {
        phase: 'saving_invite_links',
        message: `Saving invite links ${params.processedCount}/${params.totalLinks}`,
        stageCurrent: params.processedCount,
        stageTotal: params.totalLinks,
        warnings: params.warnings,
      },
    );

    return {
      existing,
      upserted,
      observedAt,
      joinedObservation: joinedObserved ? params.link.usage : null,
      requestedObservation: requestedObserved ? params.link.requested : null,
      matchedMember: Boolean(attribution.creatorMemberId),
      unresolved:
        attribution.creatorMatchSource ===
        TelegramInviteLinkCreatorMatchSource.UNRESOLVED,
    };
  }

  async recordSingleInviteObservation(
    workspaceId: string,
    channelId: string,
    observation: Awaited<ReturnType<TelegramInviteSyncService['persistInviteLinkFromRemote']>>,
  ) {
    if (observation.joinedObservation == null && observation.requestedObservation == null) return;
    const link = observation.upserted;
    await this.telegramInviteSnapshotStore.persistInviteLinkSnapshots({
      workspaceId, channelId, syncedAt: observation.observedAt,
      links: [{ id: link.id, telegramChannelId: channelId, adCampaignId: link.adCampaignId,
        joinedCount: observation.joinedObservation, requestedCount: observation.requestedObservation, isRevoked: link.isRevoked }],
    });
  }

  public async finalizeInviteLinkSync(params: {
    workspaceId: string;
    channelId: string;
    account: Parameters<TelegramInviteSyncService['syncChannelInviteLinks']>[0]['account'];
    trackedLinksRefreshed?: boolean;
    trackedLinks?: Awaited<ReturnType<TelegramInviteSyncService['loadTrackedCampaignLinks']>>;
    publishers?: PublishingInviteReaders;
    channelReference?: Parameters<TelegramInviteSyncService['syncChannelInviteLinks']>[0]['channelReference'];
    remote: TelegramInviteLinksResult;
    importedCount: number;
    updatedCount: number;
    matchedMembersCount: number;
    unresolvedCreatorsCount: number;
    affectedCampaignIds: Set<string>;
    onProgress?: BulkProgressCallback;
    progressStep: { current: number; total: number };
  }) {
    if (params.channelReference && !params.trackedLinksRefreshed) await this.refreshTrackedCampaignLinks({ ...params, channelReference: params.channelReference });
    const campaignIds = [...params.affectedCampaignIds];
    if (campaignIds.length) {
      await this.telegramChannelsSupportService.notifyDetailedTaskProgress(
        params.onProgress,
        params.progressStep.current,
        params.progressStep.total,
        `Recalculating metrics for ${campaignIds.length} affected campaigns`,
      );
    }
    for (const [index, campaignId] of campaignIds.entries()) {
      await this.telegramInviteCampaignService.recalculateCampaignMetricsById(
        campaignId,
        params.workspaceId,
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

    const status =
      params.remote.scope === 'ALL_ADMINS' && params.remote.expectedTotalLinks != null
        ? TelegramDataSourceStatus.SUCCESS
        : TelegramDataSourceStatus.PARTIAL;
    const fetchedTotalLinks = params.remote.links.length;
    const missingTotalLinks = params.remote.expectedTotalLinks == null ? null :
      Math.max(0, params.remote.expectedTotalLinks - fetchedTotalLinks);
    // Invite requested counters are link-specific and may omit revoked/deleted
    // links or pending metadata. They must never overwrite the channel queue.
    const pendingJoinRequestsCount = params.remote.pendingJoinRequestsCount;
    if (
      typeof pendingJoinRequestsCount === 'number' &&
      Number.isInteger(pendingJoinRequestsCount) &&
      pendingJoinRequestsCount >= 0
    ) {
      const pendingRequestsUpdate =
        await this.prisma.telegramChannel.updateMany({
          where: {
            id: params.channelId,
            workspaceId: params.workspaceId,
            OR: [
              { pendingJoinRequestsVerified: false },
              { pendingJoinRequestsCount: { not: pendingJoinRequestsCount } },
            ],
          },
          data: { pendingJoinRequestsCount, pendingJoinRequestsVerified: true },
        });
      // Store a comparable audience point only when the pending-request value
      // actually changed; this keeps the rolling request delta useful without
      // creating idle snapshots on every invite-link sync.
      if ((pendingRequestsUpdate?.count ?? 0) > 0) {
        await this.telegramChannelsSupportService.createAudienceSnapshotSafely(
          params.channelId,
          'invite-links',
        );
      }
    }
    await this.sourceAccessService.recordDataSource({
      workspaceId: params.workspaceId,
      channelId: params.channelId,
      sourceId: params.account.id,
      sourceType: TelegramSourceType.MTPROTO,
      dataType: TelegramChannelDataType.INVITE_LINKS,
      status,
      errorMessage: status === TelegramDataSourceStatus.PARTIAL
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
    });

    return {
      imported: params.importedCount,
      updated: params.updatedCount,
      scope: params.remote.scope,
      expectedTotalLinks: params.remote.expectedTotalLinks,
      fetchedTotalLinks,
      missingTotalLinks,
      warnings: params.remote.warnings,
    };
  }

  async loadTrackedCampaignLinks(workspaceId: string, channelId: string) {
    const promotionLinks = await loadTrackedPromotionLinks(this.prisma, workspaceId, channelId);
    const promotionIds = [...(promotionLinks.get(channelId) ?? [])];
    return this.prisma.telegramInviteLink.findMany({
      where: {
        workspaceId: workspaceId, telegramChannelId: channelId, isRevoked: false,
        OR: [
          { adCampaign: { endedAt: null } },
          { id: { in: promotionIds } },
          { mutualPromotionParticipants: { some: { folder: { status: { notIn: ['DRAFT', 'CANCELLED'] } } } } },
          {
            botRequestTrackingCampaigns: { some: { adCampaign: { endedAt: null } } },
          },
        ],
      },
      orderBy: [{ requestedObservedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      select: { url: true, adCampaignId: true, name: true, creatorTelegramUserId: true,
        creatorUsername: true, creatorFirstName: true, creatorLastName: true, creatorPhotoUrl: true,
        telegramCreatedAt: true, expireDate: true, memberLimit: true, createsJoinRequest: true },
    });
  }

  private async refreshTrackedCampaignLinks(
    params: Parameters<TelegramInviteSyncService['finalizeInviteLinkSync']>[0] & {
      channelReference: NonNullable<Parameters<TelegramInviteSyncService['finalizeInviteLinkSync']>[0]['channelReference']>;
    },
  ) {
    const tracked = params.trackedLinks ?? await this.loadTrackedCampaignLinks(params.workspaceId, params.channelId);
    if (!tracked.length) return new Set<string>();
    const maps = await this.telegramInviteAttributionService.buildInviteAttributionMaps(params.workspaceId);
    let alternatives: ReturnType<typeof loadAlternatives> | undefined;
    const loadAlternatives = () => this.prisma.telegramUserAccountIntegration.findMany({
      where: { workspaceId: params.workspaceId, isActive: true,
        status: TelegramUserAccountStatus.connected, sessionEncrypted: { not: null },
        // The nightly sync never brings in another publishing account.
        ...(params.publishers ? { mtprotoPublishingEnabled: false } : {}),
        id: { not: params.account.id } },
    });
    let incompleteCount = 0;
    // Checked again before every link: publications go first, and a rate limit
    // or timeout ends the account's link reads. Skipped links keep their data.
    const paused = async () => params.account.mtprotoPublishingEnabled !== false &&
      Boolean(await params.publishers?.blockedBy(params.account.id));
    for (const [index, stored] of tracked.entries()) {
      const { url } = stored;
      if (await paused()) { incompleteCount += tracked.length - index; break; }
      const knownInvite = stored.creatorTelegramUserId ? {
        url, title: stored.name, telegramCreatorUserId: stored.creatorTelegramUserId,
        creatorUsername: stored.creatorUsername, creatorFirstName: stored.creatorFirstName,
        creatorLastName: stored.creatorLastName, creatorPhotoUrl: stored.creatorPhotoUrl,
        createdAt: stored.telegramCreatedAt, startDate: null, expireDate: stored.expireDate,
        usageLimit: stored.memberLimit, requestNeeded: stored.createsJoinRequest !== false,
        permanent: false, revoked: false,
      } : undefined;
      let detail: Awaited<ReturnType<TelegramMtprotoClient['getChannelInviteLink']>> | undefined;
      const read = async (account: typeof params.account) => {
        try {
          const result = await this.mtprotoClient.getChannelInviteLink({
            ...this.telegramChannelAccessService.accountCredentials(account),
            ...params.publishers?.readOptions(account),
            channel: params.channelReference, inviteLink: url, preferLivePending: true,
            knownInvite, onReadError: (error) => void params.publishers?.observe(account.id, error),
          });
          detail = {
            ...result,
            ...(result.usageObserved === false && detail?.usageObserved !== false && detail
              ? { usage: detail.usage, usageObserved: true } : {}),
            ...(result.requestedObserved === false && detail?.requestedObserved !== false && detail
              ? { requested: detail.requested, requestedObserved: true } : {}),
          };
          return detail.usageObserved !== false && detail.requestedObserved !== false;
        } catch (error) {
          await params.publishers?.observe(account.id, error);
          return false;
        }
      };
      if (!await read(params.account)) {
        if (await paused()) { incompleteCount += tracked.length - index; break; }
        const accounts = await (alternatives ??= loadAlternatives());
        const ordered = [...accounts].sort((a, b) =>
          Number(b.telegramUserId === stored.creatorTelegramUserId) -
          Number(a.telegramUserId === stored.creatorTelegramUserId));
        for (const account of ordered) {
          if (await read(account)) break;
        }
      }
      if (!detail || detail.usageObserved === false || detail.requestedObserved === false) incompleteCount += 1;
      if (!detail) {
        const unavailable = {
          joinedObserved: false as const,
          requestedObserved: false as const,
        };
        await this.prisma.telegramInviteLink.updateMany({
          where: { workspaceId: params.workspaceId, telegramChannelId: params.channelId, url,
            OR: Object.keys(unavailable).flatMap((field) => [{ [field]: true }, { [field]: null }]) },
          data: unavailable,
        });
        continue;
      }
      const observation = await this.persistInviteLinkFromRemote({
          workspaceId: params.workspaceId, channelId: params.channelId, maps,
          link: detail,
          processedCount: 1, totalLinks: 1, warnings: [], progressStep: params.progressStep,
          keepCreatorPhoto: Boolean(params.publishers?.readOptions(params.account).carefulRead),
        });
        await this.recordSingleInviteObservation(params.workspaceId, params.channelId, observation);
        if (observation.upserted.adCampaignId) params.affectedCampaignIds.add(observation.upserted.adCampaignId);
    }
    if (incompleteCount) {
      params.remote.scope = 'PARTIAL_ADMINS';
      params.remote.warnings.push(`Live counters could not be confirmed for ${incompleteCount} tracked promotion or campaign invite links.`);
    }
    return new Set(tracked.map(({ url }) => url));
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
      mtprotoPublishingEnabled?: boolean;
    };
    channelReference: {
      username?: string | null;
      telegramChatId?: string | null;
      inviteLink?: string | null;
      telegramAccessHash?: string | null;
    };
    prefetchedRemote?: TelegramInviteLinksResult | null;
    onProgress?: BulkProgressCallback;
    progressStep?: { current: number; total: number };
  }) {
    const remote =
      params.prefetchedRemote ??
      (await this.mtprotoClient.getAllChannelInviteLinks({
        ...this.telegramChannelAccessService.accountCredentials(params.account),
        channel: params.channelReference,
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
    const persistedLinks: Array<{
      id: string;
      telegramChannelId: string;
      adCampaignId: string | null;
      joinedCount: number | null;
      requestedCount: number | null;
      isRevoked: boolean;
    }> = [];
    const syncedAt = new Date();
    const totalLinks = remote.links.length;
    const refreshedUrls = await this.refreshTrackedCampaignLinks({
      ...params, remote, importedCount, updatedCount, matchedMembersCount, unresolvedCreatorsCount,
      affectedCampaignIds, progressStep,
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

    for (const [index, link] of remote.links.entries()) {
      if (refreshedUrls.has(link.url)) { updatedCount += 1; continue; }
      const persisted = await this.persistInviteLinkFromRemote({
        workspaceId: params.workspaceId,
        channelId: params.channelId,
        link,
        maps,
        processedCount: index + 1,
        totalLinks,
        warnings: remote.warnings,
        onProgress: params.onProgress,
        progressStep,
      });
      if (persisted.matchedMember) matchedMembersCount += 1;
      if (persisted.unresolved) unresolvedCreatorsCount += 1;
      if (persisted.existing) {
        updatedCount += 1;
        if (persisted.existing.adCampaignId) {
          affectedCampaignIds.add(persisted.existing.adCampaignId);
        }
      } else {
        importedCount += 1;
      }
      if (persisted.upserted.adCampaignId) {
        affectedCampaignIds.add(persisted.upserted.adCampaignId);
      }
      if (persisted.joinedObservation != null || persisted.requestedObservation != null) persistedLinks.push({
        id: persisted.upserted.id,
        telegramChannelId: persisted.upserted.telegramChannelId,
        adCampaignId: persisted.upserted.adCampaignId ?? null,
        joinedCount: persisted.joinedObservation,
        requestedCount: persisted.requestedObservation,
        isRevoked: persisted.upserted.isRevoked,
      });
    }

    await this.telegramInviteSnapshotStore.persistInviteLinkSnapshots({
      workspaceId: params.workspaceId,
      channelId: params.channelId,
      syncedAt,
      links: persistedLinks,
    });

    return this.finalizeInviteLinkSync({
      trackedLinksRefreshed: true,
      workspaceId: params.workspaceId,
      channelId: params.channelId,
      account: params.account,
      channelReference: params.channelReference,
      remote,
      importedCount,
      updatedCount,
      matchedMembersCount,
      unresolvedCreatorsCount,
      affectedCampaignIds,
      onProgress: params.onProgress,
      progressStep,
    });
  }
}
