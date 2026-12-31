import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CrossPromotionPlacementPost } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { CreateCrossPromotionPlanDto } from './dto';
import { hasPostContent } from './cross-promotion-post-content';
import {
  isDebtOnlySchedule,
  isPartnerOnlyPlan,
} from './cross-promotion-debt-only';

export const RESCHEDULING_TIMEOUT_MS = 5 * 60_000;

export function nextPublisherDeletionAt(post: CrossPromotionPlacementPost) {
  const placements = post.publisherPublications?.length
    ? post.publisherPublications.flatMap(
        (publication) => publication.placements,
      )
    : (post.publisherPlacements ?? []);
  const timestamps = placements
    .flatMap((placement) =>
      placement.deleteAt ? [Date.parse(placement.deleteAt)] : [],
    )
    .filter(
      (timestamp) => Number.isFinite(timestamp) && timestamp > Date.now(),
    );
  return timestamps.length ? new Date(Math.min(...timestamps)) : null;
}

export function firstLifecycleAt(dto: CreateCrossPromotionPlanDto) {
  const timestamps = [
    ...publisherPlacements(
      dto.publicationPost,
      dto.publisherChannelIds,
      dto.scheduledAt,
    ),
    ...partnerPlacements(dto.publicationPost),
  ]
    .flatMap((placement) => [placement.scheduledAt, placement.deleteAt])
    .filter((value): value is string => Boolean(value))
    .map((value) => Date.parse(value))
    .filter(Number.isFinite);
  return timestamps.length ? new Date(Math.min(...timestamps)) : null;
}

export function firstPartnerPublicationAt(dto: CreateCrossPromotionPlanDto) {
  const timestamps = partnerPlacements(dto.publicationPost)
    .map((placement) => Date.parse(placement.scheduledAt))
    .filter(Number.isFinite);
  return timestamps.length ? new Date(Math.min(...timestamps)) : null;
}

export function firstOwnPublicationAt(dto: CreateCrossPromotionPlanDto) {
  const timestamps = publisherPlacements(dto.publicationPost)
    .map((placement) => Date.parse(placement.scheduledAt))
    .filter(Number.isFinite);
  return timestamps.length ? new Date(Math.min(...timestamps)) : null;
}

export function publisherPlacements(
  post: CrossPromotionPlacementPost,
  publisherChannelIds: string[] = [],
  scheduledAt?: string,
): Array<{
  telegramChannelId: string;
  scheduledAt: string;
  deleteAt?: string | null;
}> {
  if (post.publisherPublications?.length) {
    return post.publisherPublications.flatMap(
      (publication) => publication.placements,
    );
  }
  return (
    post.publisherPlacements ??
    publisherChannelIds.map((telegramChannelId) => ({
      telegramChannelId,
      scheduledAt: scheduledAt ?? '',
    }))
  );
}

function partnerPlacements(post: CrossPromotionPlacementPost): Array<{
  telegramChannelId: string;
  scheduledAt: string;
  deleteAt?: string | null;
}> {
  if (post.partnerPublications?.length) {
    return post.partnerPublications.flatMap(
      (publication) => publication.placements,
    );
  }
  return post.partnerPlacements ?? [];
}

export function normalizePlanIds(ids: string[]) {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

export function replacementPlanFields(dto: CreateCrossPromotionPlanDto) {
  return {
    advertiserId: dto.advertiserId || null,
    kind: dto.kind,
    title: dto.title.trim(),
    publisherChannelIds: normalizePlanIds(dto.publisherChannelIds),
    targets: dto.targets as unknown as Prisma.InputJsonValue,
    publicationPost: dto.publicationPost,
    scheduledAt: new Date(dto.scheduledAt),
    trackingEndsAt: dto.trackingEndsAt ? new Date(dto.trackingEndsAt) : null,
  };
}

/** A channel-less promo is a free creative and fits any promoted channel. */
export function promoFitsChannel(
  promo: { telegramChannelId: string | null } | undefined,
  telegramChannelId: string,
) {
  return Boolean(
    promo &&
    (promo.telegramChannelId === null ||
      promo.telegramChannelId === telegramChannelId),
  );
}

export async function validatePlanInput(
  prisma: PrismaService,
  workspaceId: string,
  dto: CreateCrossPromotionPlanDto,
  options: {
    allowDeferredOwnOnly?: boolean;
    allowExistingPartnerOnly?: boolean;
  } = {},
) {
  const publisherChannelIds = normalizePlanIds(dto.publisherChannelIds);
  if (!publisherChannelIds.length)
    throw new BadRequestException('Select at least one publishing channel');
  const promoIds = dto.targets.flatMap((target) =>
    target.clientId ? [target.clientId] : [],
  );
  if (
    dto.kind === 'DIRECT_MUTUAL' &&
    new Set(promoIds).size !== promoIds.length
  )
    throw new BadRequestException('Promo identities must be unique');
  if (dto.advertiserId) {
    const advertiser = await prisma.telegramAdvertiser.findFirst({
      where: { id: dto.advertiserId, workspaceId },
      select: { id: true },
    });
    if (!advertiser)
      throw new NotFoundException('Partner CRM client is unavailable');
  }
  const targetChannelIds = normalizePlanIds(
    dto.targets.map((target) => target.telegramChannelId),
  );
  const allChannelIds = normalizePlanIds([
    ...publisherChannelIds,
    ...targetChannelIds,
  ]);
  const channels = await prisma.telegramChannel.findMany({
    where: { workspaceId, id: { in: allChannelIds } },
    select: { id: true, adminLinks: { take: 1, select: { id: true } } },
  });
  if (channels.length !== allChannelIds.length)
    throw new NotFoundException(
      'One or more Telegram channels are unavailable',
    );
  const ownIds = new Set(
    channels
      .filter((channel) => channel.adminLinks.length)
      .map((channel) => channel.id),
  );
  if (publisherChannelIds.some((id) => !ownIds.has(id)))
    throw new BadRequestException(
      'Publishing channels must be connected workspace channels',
    );
  const [promos, links] = await Promise.all([
    prisma.promo.findMany({
      where: {
        workspaceId,
        id: {
          in: normalizePlanIds(
            dto.targets.flatMap((target) =>
              target.promoId ? [target.promoId] : [],
            ),
          ),
        },
      },
      select: { id: true, telegramChannelId: true },
    }),
    prisma.telegramInviteLink.findMany({
      where: {
        workspaceId,
        id: {
          in: normalizePlanIds(
            dto.targets.map((target) => target.inviteLinkId),
          ),
        },
        isRevoked: false,
      },
      select: {
        id: true,
        telegramChannelId: true,
        joinedCount: true,
        requestedCount: true,
        createdAt: true,
      },
    }),
  ]);
  const promoById = new Map(promos.map((promo) => [promo.id, promo]));
  const linkById = new Map(links.map((link) => [link.id, link]));
  for (const target of dto.targets) {
    if (
      target.promoId &&
      !promoFitsChannel(promoById.get(target.promoId), target.telegramChannelId)
    )
      throw new BadRequestException(
        'Every promo must belong to its promoted channel',
      );
    if (
      !target.promoId &&
      dto.kind === 'OWN_CHANNELS' &&
      dto.publicationPost.partnerPostSource !== 'CUSTOM'
    )
      throw new BadRequestException(
        'Every own-channel target needs a promo or a custom post',
      );
    if (
      target.publisherChannelId &&
      (dto.kind !== 'OWN_CHANNELS' ||
        !publisherChannelIds.includes(target.publisherChannelId))
    )
      throw new BadRequestException(
        'Every unique invite link must use a selected publishing channel',
      );
    if (
      linkById.get(target.inviteLinkId)?.telegramChannelId !==
      target.telegramChannelId
    )
      throw new BadRequestException(
        'Every invite link must belong to its promoted channel',
      );
  }
  const publicationPost = dto.publicationPost;
  const publisherPublications = publicationPost.publisherPublications;
  const deferred =
    (options.allowDeferredOwnOnly && isDebtOnlySchedule(dto)) ||
    (options.allowExistingPartnerOnly && isPartnerOnlyPlan(dto));
  if (
    publisherPublications?.length
      ? publisherPublications.some(
          (publication) =>
            !publication.id ||
            !publication.placements.length ||
            !hasPostContent(publication.post),
        )
      : !deferred && !hasPostContent(publicationPost)
  )
    throw new BadRequestException('Publication post is empty');
  const configuredPublisherPlacements = publisherPlacements(
    publicationPost,
    publisherChannelIds,
    dto.scheduledAt,
  );
  if (!configuredPublisherPlacements.length && !deferred)
    throw new BadRequestException('Add at least one publishing slot');
  if (
    configuredPublisherPlacements.some(
      (placement) =>
        !publisherChannelIds.includes(placement.telegramChannelId) ||
        !Number.isFinite(Date.parse(placement.scheduledAt)),
    )
  )
    throw new BadRequestException(
      'Every publisher publication must use a selected channel and valid slot',
    );
  return { publisherChannelIds, links };
}
