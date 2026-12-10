import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { publisherPlacements } from './cross-promotion-plan-input';
import type { CreateCrossPromotionPlanDto } from './dto';

const LEGACY_PUBLICATION_ID = 'legacy-publisher-publication';

type Slot = {
  publicationId: string;
  placement: CrossPromotionChannelPlacementInput;
};

type StoredPlan = {
  publicationPost?: unknown;
  placementPostIds?: unknown;
  publisherChannelIds?: string[];
  scheduledAt: Date;
};

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

/** The oldest plans keep only channel ids and one plan time. */
function publisherSlots(
  post: CrossPromotionPlacementPost,
  publisherChannelIds: string[],
  scheduledAt: string,
): Slot[] {
  if (post.publisherPublications?.length)
    return post.publisherPublications.flatMap((publication) =>
      publication.placements.map((placement) => ({
        publicationId: publication.id,
        placement,
      })),
    );
  return publisherPlacements(post, publisherChannelIds, scheduledAt).map(
    (placement) => ({ publicationId: LEGACY_PUBLICATION_ID, placement }),
  );
}

const slotKey = (publicationId: string, channelId: string) =>
  `${publicationId}:${channelId}`;

/**
 * The stored Telegram post of a slot. Links written before publication ids
 * existed match by channel; 'ambiguous' means a post may exist but cannot be
 * identified safely.
 */
function slotLink(links: ScheduledPost[], slot: Slot) {
  const channelId = slot.placement.telegramChannelId;
  const exact = links.find(
    (link) =>
      (link.publicationId ?? LEGACY_PUBLICATION_ID) === slot.publicationId &&
      link.telegramChannelId === channelId,
  );
  if (exact) return exact;
  const unlabelled = links.filter(
    (link) => !link.publicationId && link.telegramChannelId === channelId,
  );
  if (unlabelled.length > 1) return 'ambiguous';
  return unlabelled[0];
}

/**
 * A metadata-only save writes the plan, never Telegram. It must not move,
 * remove or replace a publication whose post has not been sent, nor promise a
 * new future publication: Telegram would keep publishing the old schedule
 * while the plan shows another one.
 */
export async function assertUnsentPublicationsKept(
  prisma: PrismaService,
  workspaceId: string,
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  now = Date.now(),
) {
  const storedPost = json<CrossPromotionPlacementPost>(
    existing.publicationPost,
    {} as CrossPromotionPlacementPost,
  );
  const stored = publisherSlots(
    storedPost,
    existing.publisherChannelIds ?? [],
    existing.scheduledAt.toISOString(),
  );
  // A legacy plan stores one implicit publication; the editor sends it with
  // its own id.
  const legacy =
    !storedPost.publisherPublications?.length &&
    dto.publicationPost.publisherPublications?.length === 1;
  const next = new Map(
    publisherSlots(
      dto.publicationPost,
      dto.publisherChannelIds,
      dto.scheduledAt,
    ).map((slot) => [
      slotKey(
        legacy ? LEGACY_PUBLICATION_ID : slot.publicationId,
        slot.placement.telegramChannelId,
      ),
      slot.placement,
    ]),
  );
  const storedKeys = new Set(
    stored.map((slot) =>
      slotKey(slot.publicationId, slot.placement.telegramChannelId),
    ),
  );
  const added = [...next].some(
    ([key, placement]) =>
      !storedKeys.has(key) && Date.parse(placement.scheduledAt) > now,
  );
  const links = json<ScheduledPost[]>(existing.placementPostIds, []);
  const touched = stored
    .filter((slot) => {
      const after = next.get(
        slotKey(slot.publicationId, slot.placement.telegramChannelId),
      );
      return (
        !after ||
        Date.parse(after.scheduledAt) !== Date.parse(slot.placement.scheduledAt)
      );
    })
    .map((slot) => slotLink(links, slot));
  const postIds = touched.flatMap((link) =>
    link && link !== 'ambiguous' ? [link.managedPostId] : [],
  );
  const unsent = postIds.length
    ? await prisma.telegramManagedPost.findMany({
        where: {
          workspaceId,
          id: { in: postIds },
          status: { not: 'PUBLISHED' },
        },
        select: { id: true },
      })
    : [];
  if (added || unsent.length || touched.includes('ambiguous'))
    throw new BadRequestException(
      'A publication that has not been sent yet cannot be moved, removed or added here. Change it from its own publication schedule so Telegram is updated too.',
    );
}

/** A conditional plan write found the row changed since it was checked. */
export function rethrowStaleWrite(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  )
    throw new ConflictException(
      'The promotion changed while saving. Reload it and try again.',
    );
  throw error;
}
