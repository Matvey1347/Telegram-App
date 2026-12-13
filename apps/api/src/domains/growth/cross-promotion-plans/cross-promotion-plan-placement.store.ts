import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import {
  CreateCrossPromotionPlanDto,
  SaveCrossPromotionPlacementsDto,
} from './dto';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import {
  publisherPlacements,
  replacementPlanFields,
} from './cross-promotion-plan-input';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';

export const acceptedStatuses = new Set([
  'SCHEDULED',
  'PUBLISHING',
  'PUBLISHED',
]);

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

export class CrossPromotionPlanPlacementStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly readService: CrossPromotionPlanReadService,
    private readonly publicationPostResolver: CrossPromotionPublicationPostResolverService,
  ) {}

  /** The placement fields to write and the status they imply; null if gone. */
  private async placementWrite(
    workspaceId: string,
    id: string,
    dto: SaveCrossPromotionPlacementsDto,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const row = await client.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: {
        publisherChannelIds: true,
        publicationPost: true,
        scheduledAt: true,
      },
    });
    if (!row) return null;
    const publisherIds = new Set(row.publisherChannelIds);
    if (
      dto.placements.some(
        (placement) => !publisherIds.has(placement.telegramChannelId),
      )
    )
      throw new BadRequestException(
        'Placement channel is not part of this plan',
      );
    const managedPosts = dto.placements.length
      ? await client.telegramManagedPost.findMany({
          where: {
            workspaceId,
            OR: dto.placements.map((placement) => ({
              id: placement.managedPostId,
              telegramChannelId: placement.telegramChannelId,
            })),
          },
          select: { status: true },
        })
      : [];
    if (managedPosts.length !== dto.placements.length)
      throw new BadRequestException(
        'One or more scheduled posts are unavailable',
      );
    const configuredPost = row.publicationPost as CrossPromotionPlacementPost;
    const expectedPlacements = publisherPlacements(
      configuredPost,
      row.publisherChannelIds,
      row.scheduledAt.toISOString(),
    ).length;
    const scheduled =
      expectedPlacements > 0 &&
      managedPosts.length === expectedPlacements &&
      managedPosts.every(({ status }) => acceptedStatuses.has(status));
    return {
      placementPostIds: dto.placements as unknown as Prisma.InputJsonValue,
      status: scheduled ? ('SCHEDULED' as const) : ('DRAFT' as const),
      lastError: dto.lastError ?? null,
    };
  }

  /**
   * With `tx` the write joins the transaction that creates the post, so a
   * failure leaves neither; the wake-up is skipped there, the post is a draft.
   */
  async savePlacements(
    workspaceId: string,
    id: string,
    dto: SaveCrossPromotionPlacementsDto,
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const data = await this.placementWrite(workspaceId, id, dto, client);
    if (!data) throw new NotFoundException('Cross-promotion plan not found');
    const updated = await client.crossPromotionPlan.update({
      where: { id },
      data,
    });
    if (!tx) notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.readService.shape(workspaceId, updated);
  }

  /** A draft that still holds exactly the placements a job last saw. */
  private heldDraft(
    workspaceId: string,
    id: string,
    seen: ScheduledPlacement[],
  ) {
    return {
      id,
      workspaceId,
      status: 'DRAFT' as const,
      placementPostIds: { equals: seen as unknown as Prisma.InputJsonValue },
    };
  }

  /**
   * A job's write, without the read model. It applies only to a draft that
   * still holds the placements the job last saw; a plan that is gone, left
   * the draft state or was rewritten meanwhile is left alone, and the answer
   * is false. A placement whose post or channel is gone still throws, so the
   * job's retry starts from what is really there.
   */
  async saveDraftPlacements(
    workspaceId: string,
    id: string,
    dto: SaveCrossPromotionPlacementsDto,
    seen: ScheduledPlacement[],
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const data = await this.placementWrite(workspaceId, id, dto, client);
    if (!data) return false;
    const { count } = await client.crossPromotionPlan.updateMany({
      where: this.heldDraft(workspaceId, id, seen),
      data,
    });
    if (!tx && count && data.status === 'SCHEDULED') {
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    }
    return count === 1;
  }

  async holdsDraft(
    workspaceId: string,
    id: string,
    seen: ScheduledPlacement[],
  ) {
    const count = await this.prisma.crossPromotionPlan.count({
      where: this.heldDraft(workspaceId, id, seen),
    });
    return count === 1;
  }

  async placementsForReschedule(
    workspaceId: string,
    id: string,
    expectedStatus?: 'ACTIVE',
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        scheduledAt: true,
        placementPostIds: true,
      },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    if (row.status === 'CANCELLED') {
      throw new BadRequestException('Cancelled promotions cannot be edited');
    }
    if (row.status === 'RESCHEDULING') {
      const interruptedBefore = new Date(Date.now() - 5 * 60_000);
      if (row.updatedAt >= interruptedBefore) {
        throw new BadRequestException(
          'This promotion is already being rescheduled',
        );
      }
    }
    if (expectedStatus && row.status !== expectedStatus) {
      throw new BadRequestException(
        'Only an active promotion can be replaced and published now',
      );
    }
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

  async claimRescheduling(workspaceId: string, id: string) {
    const interruptedBefore = new Date(Date.now() - 5 * 60_000);
    const [claimed] = await this.prisma.crossPromotionPlan.updateManyAndReturn({
      where: {
        id,
        workspaceId,
        OR: [
          { status: { in: ['DRAFT', 'SCHEDULED', 'ACTIVE'] } },
          { status: 'RESCHEDULING', updatedAt: { lt: interruptedBefore } },
        ],
      },
      data: { status: 'RESCHEDULING', lastError: null },
      select: { revision: true },
    });
    if (!claimed) {
      throw new BadRequestException(
        'This promotion is already being changed or can no longer be rescheduled',
      );
    }
    return claimed.revision;
  }

  async markRescheduling(
    workspaceId: string,
    id: string,
    lastError: string | null,
    claim?: { revision: number; recoveryDraft?: CreateCrossPromotionPlanDto },
  ) {
    const recoveryDraft = claim?.recoveryDraft;
    const updated = await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        ...(claim && { status: 'RESCHEDULING', revision: claim.revision }),
      },
      data: {
        ...(recoveryDraft && {
          ...replacementPlanFields(recoveryDraft),
          partnerTelegramUsername:
            recoveryDraft.partnerTelegramUsername?.trim() || null,
          nextDueAt: null,
        }),
        status: 'DRAFT',
        lastError,
      },
    });
    if (!updated.count)
      throw new NotFoundException('Cross-promotion plan not found');
  }

  async appendReschedulingPlacement(
    workspaceId: string,
    id: string,
    placement: ScheduledPlacement,
    revision: number,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: 'RESCHEDULING', revision },
      select: { placementPostIds: true },
    });
    if (!row)
      throw new BadRequestException('Promotion reschedule was interrupted');
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    if (
      placements.some((item) => item.managedPostId === placement.managedPostId)
    )
      return revision;
    const updated = await this.prisma.crossPromotionPlan.update({
      where: { id, workspaceId, status: 'RESCHEDULING', revision },
      data: {
        placementPostIds: [
          ...placements,
          placement,
        ] as unknown as Prisma.InputJsonValue,
      },
      select: { revision: true },
    });
    return updated.revision;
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

  async replacePublicationPlacements(
    workspaceId: string,
    id: string,
    publicationId: string,
    dto: CreateCrossPromotionPlanDto,
    replacements: ScheduledPlacement[],
    status?: 'SCHEDULED' | 'ACTIVE',
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
      select: { placementPostIds: true, publicationPost: true, status: true },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    const stored = row.publicationPost as CrossPromotionPlacementPost;
    const changed = dto.publicationPost.publisherPublications?.find((item) => item.id === publicationId);
    const updated = await this.prisma.crossPromotionPlan.update({
      where: { id, workspaceId },
      data: {
        publicationPost: !status && stored.publisherPublications?.length && changed ? {
          ...stored,
          publisherPublications: stored.publisherPublications.map((item) => item.id === publicationId ? changed : item),
        } : dto.publicationPost,
        placementPostIds: [
          ...placements.filter((item) => item.publicationId !== publicationId),
          ...replacements,
        ],
        status: status ?? row.status,
        lastError: null,
      },
    });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.readService.shape(workspaceId, updated);
  }

  async replacePublicationChannelPlacement(
    workspaceId: string,
    id: string,
    publicationId: string,
    channelId: string,
    dto: CreateCrossPromotionPlanDto,
    replacement: ScheduledPlacement,
    status: 'SCHEDULED' | 'ACTIVE',
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
      select: { placementPostIds: true, publicationPost: true },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const currentPost = json<CrossPromotionPlacementPost>(row.publicationPost, {
      title: '',
      text: '',
      imageUrls: [],
      buttonRows: [],
    });
    const nextPublication = dto.publicationPost.publisherPublications?.find(
      (publication) => publication.id === publicationId,
    );
    const nextPlacement = nextPublication?.placements.find(
      (placement) => placement.telegramChannelId === channelId,
    );
    if (!nextPublication || !nextPlacement)
      throw new BadRequestException('Partner-post channel placement not found');
    const currentPublication = currentPost.publisherPublications?.find(
      (publication) => publication.id === publicationId,
    );
    if (!currentPublication)
      throw new NotFoundException('Partner post publication not found');
    const publicationPost = {
      ...currentPost,
      publisherPublications: currentPost.publisherPublications?.map(
        (publication) =>
          publication.id !== publicationId
            ? publication
            : {
                ...publication,
                placements: publication.placements.map((placement) =>
                  placement.telegramChannelId === channelId
                    ? nextPlacement
                    : placement,
                ),
              },
      ),
    };
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    const updated = await this.prisma.crossPromotionPlan.update({
      where: { id },
      data: {
        publicationPost,
        placementPostIds: [
          ...placements.filter(
            (placement) =>
              placement.publicationId !== publicationId ||
              placement.telegramChannelId !== channelId,
          ),
          replacement,
        ],
        status,
        lastError: null,
      },
    });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.readService.shape(workspaceId, updated);
  }

  /** The plan as scheduling input, its placements as stored (`saved`), those
   * whose posts still exist, and the status of each of those posts. */
  async schedulingState(workspaceId: string, id: string) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: {
        id: true,
        status: true,
        kind: true,
        advertiserId: true,
        partnerTelegramUsername: true,
        title: true,
        publisherChannelIds: true,
        partnerChannelIds: true,
        targets: true,
        publicationPost: true,
        scheduledAt: true,
        trackingEndsAt: true,
        placementPostIds: true,
      },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    const existing = placements.length ? await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        OR: placements.map(({ managedPostId, telegramChannelId }) => ({ id: managedPostId, telegramChannelId })),
      },
      select: { id: true, status: true },
    }) : [];
    const statusById = new Map<string, string>(
      existing.map((post) => [post.id, post.status]),
    );
    return {
      status: row.status,
      dto: {
        kind: row.kind,
        advertiserId: row.advertiserId,
        partnerTelegramUsername: row.partnerTelegramUsername,
        title: row.title,
        publisherChannelIds: row.publisherChannelIds,
        partnerChannelIds: row.partnerChannelIds,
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

  /** Display data of channels for a job's failed steps. */
  async channelSummaries(workspaceId: string, ids: string[]) {
    const rows = await this.prisma.telegramChannel.findMany({
      where: { workspaceId, id: { in: ids } },
      select: { id: true, title: true, photoUrl: true, presentationIcon: true },
    });
    return rows.map(({ id, title, photoUrl, presentationIcon }) => ({
      id,
      title,
      avatarPresentation:
        iconToResolvedEmoji(presentationIcon) ??
        (photoUrl ? { type: 'image' as const, id, url: photoUrl } : null),
    }));
  }
}
