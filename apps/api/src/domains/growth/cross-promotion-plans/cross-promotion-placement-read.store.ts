import { BadRequestException, NotFoundException } from '@nestjs/common';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { CreateCrossPromotionPlanDto } from './dto';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';
import { addedUnsentSlots } from './cross-promotion-unsent-slot-guard';
import {
  channelSummaries,
  claimedPlanSnapshot,
  storedUnsentRemovals,
} from './cross-promotion-plan-queries';
import { saveRefusal } from './cross-promotion-save-refusal';
import { cleanupPostView, json } from './cross-promotion-placement-mappers';

export const acceptedStatuses = new Set([
  'SCHEDULED',
  'PUBLISHING',
  'PUBLISHED',
]);

/** Plain reads of plan placements: no claims, CAS or writes. */
export class CrossPromotionPlacementReadStore {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly publicationPostResolver: CrossPromotionPublicationPostResolverService,
  ) {}

  async placementsForReschedule(
    workspaceId: string,
    id: string,
    revision?: number,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        id,
        workspaceId,
        ...(revision !== undefined && { status: 'RESCHEDULING', revision }),
      },
      select: {
        id: true,
        status: true,
        placementPostIds: true,
      },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    if (row.status === 'CANCELLED')
      throw saveRefusal('CROSS_PROMOTION_PLAN_CANCELLED');
    if (revision === undefined && row.status === 'RESCHEDULING')
      throw saveRefusal('CROSS_PROMOTION_PLAN_HELD');
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    if (!placements.length) return placements;
    const existingPosts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        id: { in: placements.map((placement) => placement.managedPostId) },
      },
      select: { id: true },
    });
    const existingIds = new Set(existingPosts.map((post) => post.id));
    return placements.filter((placement) =>
      existingIds.has(placement.managedPostId),
    );
  }

  /** Future publications a save adds to a plan that already started. */
  async unsentAdditions(
    workspaceId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
      select: {
        status: true,
        scheduledAt: true,
        publicationPost: true,
        publisherChannelIds: true,
        placementPostIds: true,
      },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    // Only a started plan takes added posts; other states have own routes.
    if (
      !['SCHEDULED', 'ACTIVE', 'COMPLETED', 'RESCHEDULING'].includes(
        row.status,
      ) ||
      row.scheduledAt.getTime() > Date.now()
    )
      return [];
    return addedUnsentSlots(row, dto);
  }

  unsentRemovals(
    workspaceId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    return storedUnsentRemovals(this.prisma, workspaceId, id, dto);
  }

  claimedSnapshot(workspaceId: string, id: string, revision: number) {
    return claimedPlanSnapshot(this.prisma, workspaceId, id, revision);
  }

  /**
   * What a rescheduling job must remove: the plan's linked posts that still
   * exist and which of them Telegram holds. Null when the plan is gone.
   */
  async cleanupState(workspaceId: string, id: string) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: {
        status: true,
        revision: true,
        claimType: true,
        placementPostIds: true,
      },
    });
    if (!row) return null;
    const linked = json<ScheduledPlacement[]>(row.placementPostIds, []);
    const posts = linked.length
      ? await this.prisma.telegramManagedPost.findMany({
          where: {
            workspaceId,
            id: { in: linked.map(({ managedPostId }) => managedPostId) },
          },
          select: {
            id: true,
            status: true,
            telegramMessageIds: true,
            telegramScheduledMessageIds: true,
            telegramRemoteStatus: true,
          },
        })
      : [];
    return {
      status: row.status,
      revision: row.revision,
      claimType: row.claimType,
      ...cleanupPostView(linked, posts),
    };
  }

  async publicationScheduleForUpdate(
    workspaceId: string,
    id: string,
    publicationId: string,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
      select: { publicationPost: true },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const post = json<CrossPromotionPlacementPost>(row.publicationPost, {
      title: '',
      text: '',
      imageUrls: [],
      buttonRows: [],
    });
    const publication = post.publisherPublications?.find(
      (item) => item.id === publicationId,
    );
    if (!publication)
      throw new NotFoundException('Partner post publication not found');
    return publication.placements.map((placement) => ({
      telegramChannelId: placement.telegramChannelId,
      scheduledAt: placement.scheduledAt,
    }));
  }

  async managedPostsForPublicationUpdate(
    workspaceId: string,
    id: string,
    publicationId: string,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
      select: { placementPostIds: true, publicationPost: true },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    return this.publicationPostResolver.resolve({
      workspaceId,
      placementPostIds: row.placementPostIds,
      publicationPost: row.publicationPost,
      publicationId,
    });
  }

  /** The plan as scheduling input, its placements as stored (`saved`), those
   * whose posts still exist, and the status of each of those posts. */
  async schedulingState(workspaceId: string, id: string) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: {
        id: true,
        status: true,
        deferredOwnOnly: true,
        kind: true,
        advertiserId: true,
        partnerTelegramUsername: true,
        title: true,
        publisherChannelIds: true,
        targets: true,
        publicationPost: true,
        scheduledAt: true,
        trackingEndsAt: true,
        placementPostIds: true,
      },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    const existing = placements.length
      ? await this.prisma.telegramManagedPost.findMany({
          where: {
            workspaceId,
            OR: placements.map(({ managedPostId, telegramChannelId }) => ({
              id: managedPostId,
              telegramChannelId,
            })),
          },
          select: { id: true, status: true },
        })
      : [];
    const statusById = new Map<string, string>(
      existing.map((post) => [post.id, post.status]),
    );
    return {
      status: row.status,
      deferredOwnOnly: row.deferredOwnOnly,
      dto: {
        kind: row.kind,
        advertiserId: row.advertiserId,
        partnerTelegramUsername: row.partnerTelegramUsername,
        title: row.title,
        publisherChannelIds: row.publisherChannelIds,
        targets: json<CrossPromotionTargetInput[]>(row.targets, []),
        publicationPost:
          row.publicationPost as CreateCrossPromotionPlanDto['publicationPost'],
        scheduledAt: row.scheduledAt.toISOString(),
        trackingEndsAt: row.trackingEndsAt?.toISOString() ?? null,
      } satisfies CreateCrossPromotionPlanDto,
      saved: placements,
      placements: placements.filter(({ managedPostId }) =>
        statusById.has(managedPostId),
      ),
      statusById,
    };
  }

  async resumeSchedulingContext(workspaceId: string, id: string) {
    const { status, dto, placements, statusById } = await this.schedulingState(
      workspaceId,
      id,
    );
    if (status === 'RESCHEDULING') {
      throw new BadRequestException(
        'Open the promotion and schedule it again to recover the interrupted change',
      );
    }
    if (status !== 'DRAFT') {
      throw new BadRequestException('Only an incomplete promotion can resume');
    }
    const failed = [...statusById.values()].some(
      (postStatus) =>
        postStatus !== 'DRAFT' && !acceptedStatuses.has(postStatus),
    );
    if (failed) {
      throw new BadRequestException(
        'Check the failed Telegram publication before resuming this promotion',
      );
    }
    return {
      dto,
      placements,
      pendingPostIds: new Set(
        placements
          .map(({ managedPostId }) => managedPostId)
          .filter((postId) => statusById.get(postId) === 'DRAFT'),
      ),
    };
  }

  channelSummaries(workspaceId: string, ids: string[]) {
    return channelSummaries(this.prisma, workspaceId, ids);
  }
}
