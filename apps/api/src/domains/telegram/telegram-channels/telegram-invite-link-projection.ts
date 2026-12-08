import {
  type Prisma,
  TelegramInviteLinkCreatorMatchSource,
} from '@prisma/client';
import { attributeInviteLinkCreator } from '@api/telegram/shared/invites/telegram-invite-link-attribution';
import type { TelegramInviteLinksResult } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramInviteAttributionService } from './telegram-invite-attribution.service';
import type { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';
import type { TelegramChannelsSupportService } from './telegram-channels-support.service';
import type { BulkProgressCallback } from './telegram-channels.internal';
import { StaleChannelReadObservation } from './telegram-channel-read-observation';

const inviteLinkSyncExistingSelect = {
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
  remoteObservedAt: true,
  joinedObserved: true,
  requestedObserved: true,
  isRevoked: true,
  lastSyncedAt: true,
} as const;

export type InviteLinkProjectionParams = {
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
  observedAt?: Date;
  tx?: Prisma.TransactionClient;
};
export async function projectInviteLink(
  prisma: PrismaService,
  persistence: TelegramInvitePersistenceService,
  support: TelegramChannelsSupportService,
  params: InviteLinkProjectionParams,
) {
  const attribution = attributeInviteLinkCreator(
    {
      creatorTelegramUserId: params.link.telegramCreatorUserId,
      creatorUsername: params.link.creatorUsername,
      creatorFirstName: params.link.creatorFirstName,
      creatorLastName: params.link.creatorLastName,
      creatorPhotoUrl: params.link.creatorPhotoUrl,
    },
    params.maps,
  );
  const db = params.tx ?? prisma;
  if (params.tx)
    await params.tx
      .$queryRaw`SELECT id FROM "TelegramInviteLink" WHERE "workspaceId"=${params.workspaceId} AND "telegramChannelId"=${params.channelId} AND url=${params.link.url} FOR NO KEY UPDATE NOWAIT`;
  const existing = await db.telegramInviteLink.findUnique({
    where: {
      workspaceId_telegramChannelId_url: {
        workspaceId: params.workspaceId,
        telegramChannelId: params.channelId,
        url: params.link.url,
      },
    },
    select: inviteLinkSyncExistingSelect,
  });
  const joinedCount =
    params.link.usageObserved === false
      ? existing?.joinedCount
      : params.link.usage;
  const requestedCount =
    params.link.requestedObserved === false
      ? existing?.requestedCount
      : params.link.requested;
  const joinedObserved = params.link.usageObserved !== false;
  const requestedObserved = params.link.requestedObserved !== false;
  const countersConfirmed = joinedObserved && requestedObserved;
  const observedAt = params.observedAt ?? new Date();
  const previousObservation = Math.max(
    existing?.remoteObservedAt?.getTime() ?? 0,
    existing?.joinedObservedAt?.getTime() ?? 0,
    existing?.requestedObservedAt?.getTime() ?? 0,
    existing?.lastSyncedAt?.getTime() ?? 0,
  );
  if (params.observedAt && previousObservation >= +observedAt)
    throw new StaleChannelReadObservation(
      'A newer invite observation already exists',
    );
  const currentAttributedCount = (joinedCount ?? 0) + (requestedCount ?? 0);
  const preserveCreator =
    existing?.creatorTelegramUserId === params.link.telegramCreatorUserId &&
    !params.link.creatorUsername &&
    !params.link.creatorFirstName &&
    !params.link.creatorLastName &&
    !params.link.creatorPhotoUrl;
  const payload = {
    name: params.link.title || existing?.name || 'Imported MTProto link',
    // A link can be used by a promo, mutual promotion, or campaign and a
    // title/date is not a reliable signal. Campaign ownership is assigned
    // only by the explicit campaign form, never while importing from
    // Telegram.
    adCampaignId: existing?.adCampaignId ?? null,
    telegramInviteLinkId: params.link.url,
    createdBy:
      existing?.createdBy ||
      [params.link.creatorFirstName, params.link.creatorLastName]
        .filter(Boolean)
        .join(' ') ||
      attribution.creatorUsername ||
      null,
    createsJoinRequest: params.link.requestNeeded,
    expireDate: params.link.expireDate,
    memberLimit: params.link.usageLimit,
    joinedCount,
    requestedCount,
    peakAttributedCount: Math.max(
      Number(existing?.peakAttributedCount ?? 0),
      currentAttributedCount,
    ),
    isRevoked: params.link.revoked,
    lastSyncedAt: countersConfirmed ? observedAt : undefined,
    ...(params.observedAt && { remoteObservedAt: observedAt }),
    joinedObserved,
    requestedObserved,
    joinedObservedAt: joinedObserved ? observedAt : undefined,
    requestedObservedAt: requestedObserved ? observedAt : undefined,
    creatorTelegramUserId: params.link.telegramCreatorUserId,
    creatorUsername: attribution.creatorUsername,
    creatorFirstName: params.link.creatorFirstName,
    creatorLastName: params.link.creatorLastName,
    creatorPhotoUrl: params.link.creatorPhotoUrl,
    creatorMemberId: attribution.creatorMemberId,
    creatorMatchSource: attribution.creatorMatchSource,
    telegramCreatedAt: params.link.createdAt,
  };

  const upserted = await persistence.upsertInviteLinkWithRequestedCountFallback(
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
        adCampaignId: undefined,
        ...(preserveCreator
          ? {
              creatorUsername: undefined,
              creatorFirstName: undefined,
              creatorLastName: undefined,
              creatorPhotoUrl: undefined,
              creatorMemberId: undefined,
              creatorMatchSource: undefined,
            }
          : {}),
        ...(params.link.usageObserved === false
          ? { joinedCount: undefined }
          : {}),
        ...(params.link.requestedObserved === false
          ? { requestedCount: undefined }
          : {}),
      },
    },
    ...(params.tx ? ([params.tx] as const) : []),
  );

  await support.notifyInviteLinksProgress(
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

  const snapshotNeeded =
    !params.observedAt ||
    !existing ||
    (joinedObserved &&
      (existing.joinedCount !== params.link.usage ||
        existing.joinedObserved !== true)) ||
    (requestedObserved &&
      (existing.requestedCount !== params.link.requested ||
        existing.requestedObserved !== true)) ||
    existing.isRevoked !== params.link.revoked;
  return {
    existing,
    upserted,
    observedAt,
    joinedObservation:
      snapshotNeeded && joinedObserved ? params.link.usage : null,
    requestedObservation:
      snapshotNeeded && requestedObserved ? params.link.requested : null,
    matchedMember: Boolean(attribution.creatorMemberId),
    unresolved:
      attribution.creatorMatchSource ===
      TelegramInviteLinkCreatorMatchSource.UNRESOLVED,
  };
}
