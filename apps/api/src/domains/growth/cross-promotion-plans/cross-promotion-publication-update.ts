import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';
import {
  managedPostPayload,
  publisherPublications,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import type { CreateCrossPromotionPlanDto } from './dto';

/** The plan's records an in-place edit of a partner post is checked against. */
export type PublicationUpdateReads = {
  placements: () => Promise<ScheduledPost[]>;
  schedule: () => Promise<{ telegramChannelId: string; scheduledAt: string }[]>;
  posts: () => Promise<
    { id: string; linkedManagedPostId?: string; telegramChannelId: string }[]
  >;
};

/**
 * Everything checked before the first remote edit of a partner post: Telegram
 * cannot edit several channels atomically, so a refusal must come first.
 */
export async function preparePublicationUpdate(
  reads: PublicationUpdateReads,
  dto: CreateCrossPromotionPlanDto,
  publicationId: string,
) {
  const publication = publisherPublications(dto).find(
    (item) => item.id === publicationId,
  );
  if (!publication) throw new BadRequestException('Partner post not found');
  const placements = (await reads.placements()).filter(
    (item) => item.publicationId === publicationId,
  );
  if (!placements.length)
    throw new BadRequestException('Partner post has no Telegram publications');
  // This action edits an already-created Telegram message in place. It
  // cannot move its local/native delivery clock. Do not persist a changed
  // timestamp unless the replacement flow has recreated the delivery.
  const existingSchedule = await reads.schedule();
  const expectedTimes = new Map(
    existingSchedule.map((item) => [
      item.telegramChannelId,
      Date.parse(item.scheduledAt),
    ]),
  );
  if (
    publication.placements.length !== existingSchedule.length ||
    publication.placements.some(
      (item) =>
        !Number.isFinite(Date.parse(item.scheduledAt)) ||
        expectedTimes.get(item.telegramChannelId) !==
          Date.parse(item.scheduledAt),
    )
  ) {
    throw new BadRequestException(
      'A partner-post time cannot be changed in place. Replace the publication to create a new Telegram schedule.',
    );
  }
  const existingPosts = new Map(
    (await reads.posts()).map((post) => [
      post.linkedManagedPostId ?? post.id,
      post,
    ]),
  );
  // A deleted or stale managed-post record would stop the edit halfway through
  // and leave earlier channels with the new copy and later ones with the old.
  const unavailable = placements.filter((placement) => {
    const post = existingPosts.get(placement.managedPostId);
    return !post || post.telegramChannelId !== placement.telegramChannelId;
  });
  if (unavailable.length) {
    throw new BadRequestException(
      `Partner post cannot be updated because its managed post is missing for ${unavailable.map((placement) => placement.telegramChannelId).join(', ')}. Replace the publication to recreate the missing Telegram post, then try again.`,
    );
  }
  const resolved = placements.map((placement) => ({
    ...placement,
    managedPostId: existingPosts.get(placement.managedPostId)!.id,
  }));
  return {
    placements: resolved,
    edits: resolved.map((placement) => ({
      ...placement,
      // Built for its placement: without it the edit would drop the agreed
      // automatic deletion of the post.
      payload: managedPostPayload(
        dto,
        publication.post,
        publication.placements.find(
          (item) => item.telegramChannelId === placement.telegramChannelId,
        ),
      ),
    })),
  };
}

/** The partner posts as the plan stores them. */
export async function storedPublications(
  db: Pick<PrismaService, 'crossPromotionPlan'>,
  workspaceId: string,
  planId: string,
) {
  const row = await db.crossPromotionPlan.findFirst({
    where: { id: planId, workspaceId },
    select: { publicationPost: true },
  });
  const post = row?.publicationPost as {
    publisherPublications?: { id: string }[];
  } | null;
  return post?.publisherPublications ?? [];
}

/**
 * True when a partner post is stored neither as the job was admitted with it
 * (`base`) nor as the job itself saves it (`dto`): somebody changed it since,
 * and a repeat must not bring old content back over that.
 */
export function publicationsChanged(
  stored: { id: string }[],
  publicationIds: string[],
  base: Record<string, string>,
  dto: CreateCrossPromotionPlanDto,
) {
  return publicationIds.some((publicationId) => {
    const now = stableJson(stored.find(({ id }) => id === publicationId));
    const own = stableJson(
      dto.publicationPost.publisherPublications?.find(
        ({ id }) => id === publicationId,
      ),
    );
    return now !== base[publicationId] && now !== own;
  });
}

/** True once a later job has been started for the same plan. */
export async function laterPlanJob(
  db: Pick<PrismaService, 'workspaceJob'>,
  jobId: string,
) {
  const own = await db.workspaceJob.findUnique({
    where: { id: jobId },
    select: { workspaceId: true, subjectId: true, createdAt: true },
  });
  if (!own) return true;
  const later = await db.workspaceJob.findFirst({
    where: {
      workspaceId: own.workspaceId,
      subjectId: own.subjectId,
      createdAt: { gt: own.createdAt },
    },
    select: { id: true },
  });
  return Boolean(later);
}
