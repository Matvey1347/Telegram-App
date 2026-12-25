import type { CrossPromotionPlanStatus } from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { RemovalDueReader } from '../../telegram/telegram-channels/telegram-managed-post-removal-deadline';
import { placementSlot } from './cross-promotion-placement-binding';

export type StoredPlacement = {
  telegramChannelId: string;
  managedPostId: string;
  publicationId?: string | null;
};
export type ConfiguredPlacement = CrossPromotionChannelPlacementInput & {
  publicationId?: string;
};

/** A plan the lifecycle may act on: any other belongs to the change that holds it. */
export const LIFECYCLE_STATUSES: CrossPromotionPlanStatus[] = [
  'SCHEDULED',
  'ACTIVE',
];

export const configuredPlacements = (
  post: CrossPromotionPlacementPost,
): ConfiguredPlacement[] =>
  post.publisherPublications?.length
    ? post.publisherPublications.flatMap((publication) =>
        publication.placements.map((placement) => ({
          ...placement,
          publicationId: publication.id,
        })),
      )
    : (post.publisherPlacements ?? []);

/** A missing `deleteAt` is the persistent "no auto-delete" contract. */
export const isRemovalDue = (slot: { deleteAt?: string | null }, now: Date) =>
  Boolean(slot.deleteAt) && Date.parse(slot.deleteAt!) <= now.getTime();

/** The posts a plan wants removed by now. */
export function overduePostIds(
  plan: { publicationPost?: unknown; placementPostIds?: unknown },
  now: Date,
) {
  const slots = configuredPlacements(
    (plan.publicationPost ?? {}) as CrossPromotionPlacementPost,
  );
  const links = (plan.placementPostIds ?? []) as StoredPlacement[];
  return new Set(
    links.flatMap((link) => {
      const slot = placementSlot(slots, link, links);
      return slot && isRemovalDue(slot, now) ? [link.managedPostId] : [];
    }),
  );
}

/**
 * Reads the plan again: a post is removed only while the plan still says so. A
 * plan taken by an edit, cancelled or deleted meanwhile removes nothing here.
 */
export const dueByPlan =
  (
    prisma: Pick<PrismaService, 'crossPromotionPlan'>,
    planId: string,
    now: Date,
  ): RemovalDueReader =>
  async (postIds) => {
    const plan = await prisma.crossPromotionPlan.findFirst({
      where: { id: planId, status: { in: LIFECYCLE_STATUSES } },
      select: { publicationPost: true, placementPostIds: true },
    });
    if (!plan) return [];
    const overdue = overduePostIds(plan, now);
    return postIds.filter((postId) => overdue.has(postId));
  };
