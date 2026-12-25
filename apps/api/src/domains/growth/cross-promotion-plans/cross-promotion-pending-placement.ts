import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CrossPromotionPlan, Prisma } from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPendingPlacement,
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { normalizePlanIds } from './cross-promotion-plan-input';
import type {
  AddCrossPromotionPendingPublicationDto,
  CreateCrossPromotionPlanDto,
  CrossPromotionPendingPlacementDto,
  ScheduleCrossPromotionPlanDto,
} from './dto';

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

export const OPEN_PENDING = { resolvedAt: null, dismissedAt: null } as const;

/** Pending publications of a plan being saved must be ones that can be added later. */
export async function validatePendingPlacements(
  prisma: PrismaService,
  workspaceId: string,
  dto: ScheduleCrossPromotionPlanDto,
) {
  const pending = dto.pendingPlacements ?? [];
  if (!pending.length) return;
  if (dto.kind !== 'DIRECT_MUTUAL')
    throw new BadRequestException(
      'Only a mutual promotion can have posts added later',
    );
  // The post is added to the list of publications, so there must be one.
  if (!dto.publicationPost.publisherPublications?.length)
    throw new BadRequestException('Add at least one publishing slot');
  if (new Set(pending.map((item) => item.clientId)).size !== pending.length)
    throw new BadRequestException('Pending publications must be different');
  const mine = pending.filter((item) => item.side === 'MINE');
  if (mine.some((item) => !item.placements.length || repeats(item.placements)))
    throw new BadRequestException(
      'A pending publication needs each of its channels once',
    );
  const own = mine.flatMap((item) =>
    item.placements.map((slot) => slot.telegramChannelId),
  );
  const ids = normalizePlanIds([
    ...own,
    ...pending.flatMap((item) => item.targetChannelId ?? []),
  ]);
  const channels = await prisma.telegramChannel.findMany({
    where: { workspaceId, id: { in: ids } },
    select: { id: true, adminLinks: { take: 1, select: { id: true } } },
  });
  if (channels.length !== ids.length)
    throw new NotFoundException(
      'One or more Telegram channels are unavailable',
    );
  const connected = new Set(
    channels.filter((item) => item.adminLinks.length).map((item) => item.id),
  );
  if (own.some((id) => !connected.has(id)))
    throw new BadRequestException(
      'Publishing channels must be connected workspace channels',
    );
}

const repeats = (slots: { telegramChannelId: string }[]) =>
  new Set(slots.map((slot) => slot.telegramChannelId)).size !== slots.length;

export const pendingPlacementRows = (
  workspaceId: string,
  items: CrossPromotionPendingPlacementDto[],
) =>
  items.map((item) => ({
    workspaceId,
    clientId: item.clientId,
    side: item.side,
    placements: item.placements as unknown as Prisma.InputJsonValue,
    targetChannelId: item.targetChannelId || null,
  }));

/** The open ones of each plan, oldest first. */
export async function openPendingByPlan(
  prisma: PrismaService,
  workspaceId: string,
  planIds: string[],
) {
  const rows = await prisma.crossPromotionPendingPlacement.findMany({
    where: { workspaceId, planId: { in: planIds }, ...OPEN_PENDING },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const byPlan = new Map<string, CrossPromotionPendingPlacement[]>();
  for (const row of rows) {
    const items = byPlan.get(row.planId) ?? [];
    items.push({
      id: row.id,
      side: row.side,
      placements: json<CrossPromotionChannelPlacementInput[]>(
        row.placements,
        [],
      ),
      targetChannelId: row.targetChannelId,
      createdAt: row.createdAt.toISOString(),
    });
    byPlan.set(row.planId, items);
  }
  return byPlan;
}

/** What is wrong with the publication sent for a pending one, before any claim. */
export function checkPendingPublication(
  pending: { side: string; placements: unknown },
  dto: AddCrossPromotionPendingPublicationDto,
) {
  const { text, imageUrls, mediaItems } = dto.post;
  if (
    !(typeof text === 'string' && text.trim()) &&
    !imageUrls?.length &&
    !mediaItems?.length
  )
    throw new BadRequestException('Publication post is empty');
  if (pending.side === 'PARTNER') {
    if (!dto.target)
      throw new BadRequestException('Choose the promo and its invite link');
    return;
  }
  // All of its channels or none: a part would leave the rest forgotten.
  const owed = json<CrossPromotionChannelPlacementInput[]>(
    pending.placements,
    [],
  ).map((slot) => slot.telegramChannelId);
  const sent = new Set(dto.placements.map((slot) => slot.telegramChannelId));
  if (
    repeats(dto.placements) ||
    sent.size !== owed.length ||
    owed.some((id) => !sent.has(id))
  )
    throw new BadRequestException(
      'Set the time for every channel of this publication',
    );
}

/** The stored plan with the publication added under the id of the pending one. */
export function planWithPublication(
  row: CrossPromotionPlan,
  pending: { id: string; side: string },
  dto: AddCrossPromotionPendingPublicationDto,
  now = Date.now(),
): CreateCrossPromotionPlanDto {
  const stored = row.publicationPost as unknown as CrossPromotionPlacementPost;
  const mine = pending.side === 'MINE';
  const targets = json<CrossPromotionTargetInput[]>(row.targets, []);
  const { target } = dto;
  const known = targets.some(
    (item) =>
      item.telegramChannelId === target?.telegramChannelId &&
      item.inviteLinkId === target.inviteLinkId &&
      (item.promoId ?? null) === (target.promoId ?? null),
  );
  const item = {
    id: pending.id,
    post: { ...dto.post, title: dto.post.title?.trim() || row.title },
    placements: dto.placements,
  };
  // As the form counts it: tracked until the last post is deleted. A boundary
  // that has passed would hide a publication that has no end of its own.
  const ends = dto.placements.flatMap((slot) =>
    slot.deleteAt ? [Date.parse(slot.deleteAt)] : [],
  );
  const endless = !ends.length || ends.length < dto.placements.length;
  const boundary = row.trackingEndsAt?.getTime();
  const trackingEndsAt =
    boundary === undefined || (endless && boundary <= now)
      ? null
      : new Date(Math.max(boundary, ...ends)).toISOString();
  return {
    kind: row.kind,
    advertiserId: row.advertiserId,
    partnerTelegramUsername: row.partnerTelegramUsername,
    title: row.title,
    publisherChannelIds: mine
      ? normalizePlanIds([
          ...row.publisherChannelIds,
          ...dto.placements.map((slot) => slot.telegramChannelId),
        ])
      : row.publisherChannelIds,
    targets: mine || !target || known ? targets : [...targets, target],
    publicationPost: mine
      ? {
          ...stored,
          publisherPublications: [
            ...(stored.publisherPublications ?? []),
            item,
          ],
        }
      : {
          ...stored,
          partnerPublicationPost: stored.partnerPublicationPost ?? item.post,
          partnerPublications: [
            ...(stored.partnerPublications ?? []),
            { ...item, target },
          ],
        },
    scheduledAt: row.scheduledAt.toISOString(),
    trackingEndsAt,
  };
}
