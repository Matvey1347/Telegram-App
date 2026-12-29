import { BadRequestException, NotFoundException } from '@nestjs/common';
import type {
  CrossPromotionPlan,
  Prisma,
  TelegramManagedPost,
} from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPendingPlacement,
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  managedPostPayload,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { normalizePlanIds } from './cross-promotion-plan-input';
import { isDebtOnlySchedule } from './cross-promotion-debt-only';
import { contentSignature } from './cross-promotion-unsent-slot-guard';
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
  options: { allowDeferredOwnOnly?: boolean } = {},
) {
  const pending = dto.pendingPlacements ?? [];
  if (!pending.length) return;
  if (dto.kind !== 'DIRECT_MUTUAL')
    throw new BadRequestException(
      'Only a mutual promotion can have posts added later',
    );
  // The post is added to the list of publications, so there must be one.
  if (
    !dto.publicationPost.publisherPublications?.length &&
    !(options.allowDeferredOwnOnly && isDebtOnlySchedule(dto))
  )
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
  const channelIds = normalizePlanIds(
    rows.flatMap((row) => [
      ...json<CrossPromotionChannelPlacementInput[]>(row.placements, []).map(
        (slot) => slot.telegramChannelId,
      ),
      ...(row.targetChannelId ? [row.targetChannelId] : []),
    ]),
  );
  const channels = channelIds.length
    ? await prisma.telegramChannel.findMany({
        where: { workspaceId, id: { in: channelIds } },
        select: { id: true, title: true },
      })
    : [];
  const titles = new Map(
    channels.map((channel) => [channel.id, channel.title]),
  );
  const byPlan = new Map<string, CrossPromotionPendingPlacement[]>();
  for (const row of rows) {
    const items = byPlan.get(row.planId) ?? [];
    const placements = json<CrossPromotionChannelPlacementInput[]>(
      row.placements,
      [],
    );
    const ids = [
      ...placements.map((slot) => slot.telegramChannelId),
      ...(row.targetChannelId ? [row.targetChannelId] : []),
    ];
    items.push({
      id: row.id,
      side: row.side,
      placements,
      targetChannelId: row.targetChannelId,
      createdAt: row.createdAt.toISOString(),
      channelTitles: Object.fromEntries(
        ids.flatMap((id) => (titles.has(id) ? [[id, titles.get(id)!]] : [])),
      ),
    });
    byPlan.set(row.planId, items);
  }
  return byPlan;
}

/** What is wrong with the publication sent for a pending one, before any claim. */
export function checkPendingPublication(
  pending: {
    side: string;
    placements: unknown;
    targetChannelId?: string | null;
  },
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
    if (
      pending.targetChannelId &&
      dto.target.telegramChannelId !== pending.targetChannelId
    )
      throw new BadRequestException(
        'Choose the channel of the pending publication',
      );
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

/** A post of an earlier attempt that stays: it is out, or already scheduled as asked. */
export type KeptPost = {
  link: ScheduledPost;
  post: TelegramManagedPost;
  out: boolean;
};

export const isOut = (
  post: Pick<TelegramManagedPost, 'status' | 'telegramMessageIds'>,
) => post.status === 'PUBLISHED' || post.telegramMessageIds.length > 0;

/** A stored post and one about to be stored are compared as Telegram shows them. */
const contentOf = (
  post: TelegramManagedPost | ReturnType<typeof managedPostPayload>,
) =>
  contentSignature(post as unknown as Parameters<typeof contentSignature>[0]);

/** Telegram already holds exactly the post and time asked for now. */
export function scheduledAsAsked(
  post: TelegramManagedPost,
  title: string,
  dto: AddCrossPromotionPendingPublicationDto,
) {
  const slot = dto.placements.find(
    (item) => item.telegramChannelId === post.telegramChannelId,
  );
  if (!slot) return false;
  const asked = managedPostPayload(
    { title } as CreateCrossPromotionPlanDto,
    dto.post,
    slot,
  );
  return (
    post.status === 'SCHEDULED' &&
    !['UNKNOWN', 'MISSING', 'BROKEN'].includes(post.telegramRemoteStatus) &&
    post.scheduledAt?.getTime() === Date.parse(slot.scheduledAt) &&
    (post.deleteAfterHours ?? null) === (asked.deleteAfterHours ?? null) &&
    contentOf(post) === contentOf(asked)
  );
}

/**
 * The publications a request records: the asked one, and what is already out as
 * it really went out. A post that is out keeps its own time; with another text
 * than asked it is a publication of its own, so the plan never claims a text
 * its channel did not show.
 */
export function pendingPublications(
  pendingId: string,
  title: string,
  dto: AddCrossPromotionPendingPublicationDto,
  kept: KeptPost[],
) {
  const post = { ...dto.post, title: dto.post.title?.trim() || title };
  const asked = contentOf(
    managedPostPayload({ title } as CreateCrossPromotionPlanDto, dto.post),
  );
  const slotOf = (item: KeptPost) => {
    const slot = dto.placements.find(
      ({ telegramChannelId }) =>
        telegramChannelId === item.link.telegramChannelId,
    )!;
    const at = item.post.publishedAt ?? item.post.scheduledAt;
    if (!item.out || !at) return slot;
    const life = slot.deleteAt
      ? Date.parse(slot.deleteAt) - Date.parse(slot.scheduledAt)
      : null;
    const deleteAt =
      item.post.deleteAt ??
      (life === null ? null : new Date(at.getTime() + life));
    return {
      ...slot,
      scheduledAt: at.toISOString(),
      deleteAt: deleteAt?.toISOString() ?? null,
    };
  };
  const other = kept.filter((item) => contentOf(item.post) !== asked);
  const own = dto.placements.flatMap((slot) => {
    const of = (item: KeptPost) =>
      item.link.telegramChannelId === slot.telegramChannelId;
    if (other.some(of)) return [];
    const same = kept.find(of);
    return [same ? slotOf(same) : slot];
  });
  const publications = other.map((item, index) => ({
    // One of them always carries the id of the pending publication.
    id:
      !own.length && !index
        ? pendingId
        : `${pendingId}-${item.link.telegramChannelId}`,
    post: {
      title: item.post.title,
      text: item.post.text ?? '',
      imageUrls: item.post.imageUrls,
      mediaItems: item.post.mediaItems,
      buttonRows: item.post.buttonRows ?? [],
    } as unknown as typeof post,
    placements: [slotOf(item)],
  }));
  if (own.length || !kept.length)
    publications.push({ id: pendingId, post, placements: own });
  const links = kept.map(({ link }) => ({
    ...link,
    publicationId: publications.find(({ placements }) =>
      placements.some(
        (slot) => slot.telegramChannelId === link.telegramChannelId,
      ),
    )!.id,
  }));
  return { publications, links };
}

/** The stored plan with the publication added under the id of the pending one. */
export function planWithPublication(
  row: CrossPromotionPlan,
  pending: { id: string; side: string },
  dto: AddCrossPromotionPendingPublicationDto,
  publications = pendingPublications(pending.id, row.title, dto, [])
    .publications,
  now = Date.now(),
): CreateCrossPromotionPlanDto {
  const plan = row.publicationPost as unknown as CrossPromotionPlacementPost;
  const mine = pending.side === 'MINE';
  const targets = json<CrossPromotionTargetInput[]>(row.targets, []);
  const { target } = dto;
  const known = targets.some(
    (item) =>
      target?.clientId
        ? item.clientId === target.clientId
        : item.telegramChannelId === target?.telegramChannelId &&
          item.inviteLinkId === target.inviteLinkId &&
          (item.promoId ?? null) === (target.promoId ?? null),
  );
  const [item] = publications;
  const placements = publications.flatMap((added) => added.placements);
  // As the form counts it: tracked until the last post is deleted. A boundary
  // that has passed would hide a publication that has no end of its own.
  const ends = placements.flatMap((slot) =>
    slot.deleteAt ? [Date.parse(slot.deleteAt)] : [],
  );
  const endless = !ends.length || ends.length < placements.length;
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
          ...plan,
          publisherPublications: [
            ...(plan.publisherPublications ?? []),
            ...publications,
          ],
        }
      : {
          ...plan,
          partnerPublicationPost: plan.partnerPublicationPost ?? item.post,
          partnerPublications: [
            ...(plan.partnerPublications ?? []),
            { ...item, target },
          ],
        },
    scheduledAt: row.scheduledAt.toISOString(),
    trackingEndsAt,
  };
}
