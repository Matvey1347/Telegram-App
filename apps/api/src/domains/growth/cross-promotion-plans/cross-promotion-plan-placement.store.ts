import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import {
  badRequest,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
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
  firstLifecycleAt,
  publisherPlacements,
  replacementPlanFields,
  RESCHEDULING_TIMEOUT_MS,
} from './cross-promotion-plan-input';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';
import {
  addedUnsentSlots,
  checkHistoricalSave,
} from './cross-promotion-unsent-slot-guard';
import { unsentRemovals } from './cross-promotion-unsent-removal';
import { saveRefusal } from './cross-promotion-save-refusal';
import type { CompletedSaveAddition } from './cross-promotion-completed-save';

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
      },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    // A draft or a plan whose first post is still ahead is saved by its own
    // routes, which answer for it; only a started plan takes added posts.
    if (
      !['SCHEDULED', 'ACTIVE', 'COMPLETED', 'RESCHEDULING'].includes(
        row.status,
      ) ||
      row.scheduledAt.getTime() > Date.now()
    )
      return [];
    return addedUnsentSlots(row, dto);
  }

  /** Future slots a save of a started plan drops, with their Telegram posts. */
  async unsentRemovals(
    workspaceId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { in: ['SCHEDULED', 'ACTIVE'] } },
      select: { scheduledAt: true, publicationPost: true, placementPostIds: true },
    });
    if (!row || row.scheduledAt.getTime() > Date.now()) return [];
    return unsentRemovals(row, dto);
  }

  /** The stored plan under a claim: what removals are checked against. */
  async claimedSnapshot(workspaceId: string, id: string, revision: number) {
    return this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: 'RESCHEDULING', revision },
      select: { publicationPost: true, placementPostIds: true },
    });
  }

  /** Check existing slots under the same claim before scheduling new posts. */
  async preflightAddition(
    workspaceId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    claim: NonNullable<CompletedSaveAddition['claim']>,
    added: ReturnType<typeof addedUnsentSlots>,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        id,
        workspaceId,
        status: 'RESCHEDULING',
        revision: claim.revision,
        claimType: 'ADDITION',
        claimToken: claim.token,
      },
      select: {
        status: true,
        scheduledAt: true,
        publicationPost: true,
        publisherChannelIds: true,
        placementPostIds: true,
      },
    });
    if (!row) throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
    await checkHistoricalSave(
      this.prisma,
      workspaceId,
      { ...row, status: claim.previousStatus },
      dto,
      Date.now(),
      added.map(({ publicationId, placement }) => ({
        publicationId,
        telegramChannelId: placement.telegramChannelId,
        managedPostId: '',
      })),
    );
  }

  /**
   * Takes a started plan for one new partner post; only one caller wins, so a
   * repeated request cannot schedule a second Telegram post for the same slot.
   */
  async claimAddition(workspaceId: string, id: string) {
    const interruptedBefore = new Date(Date.now() - RESCHEDULING_TIMEOUT_MS);
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        id,
        workspaceId,
        OR: [
          { status: { in: ['SCHEDULED', 'ACTIVE', 'COMPLETED'] } },
          {
            status: 'RESCHEDULING',
            claimType: 'ADDITION',
            updatedAt: { lt: interruptedBefore },
          },
        ],
      },
      select: { status: true, revision: true, claimPreviousStatus: true },
    });
    const previousStatus =
      row?.status === 'RESCHEDULING' ? row.claimPreviousStatus : row?.status;
    const token = randomUUID();
    const taken =
      row &&
      previousStatus &&
      ['SCHEDULED', 'ACTIVE', 'COMPLETED'].includes(previousStatus)
        ? await this.prisma.crossPromotionPlan.updateManyAndReturn({
            where: {
              id,
              workspaceId,
              status: row.status,
              revision: row.revision,
            },
            data: {
              status: 'RESCHEDULING',
              lastError: null,
              claimType: 'ADDITION',
              claimToken: token,
              claimPreviousStatus: previousStatus,
            },
            select: { revision: true },
          })
        : [];
    if (!row || !taken.length) {
      // Say which: another change is running (try again), or no post can be
      // added to this promotion any more.
      const busy = await this.prisma.crossPromotionPlan.findFirst({
        where: { id, workspaceId, status: 'RESCHEDULING' },
        select: { id: true },
      });
      if (busy || row)
        throw new StructuredHttpException(HttpStatus.CONFLICT, {
          code: 'CROSS_PROMOTION_PLAN_HELD',
          message:
            'The promotion is being changed right now, try again in a moment',
        });
      throw badRequest(
        'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        'A post can no longer be added to this promotion',
      );
    }
    return {
      previousStatus: previousStatus as 'SCHEDULED' | 'ACTIVE' | 'COMPLETED',
      revision: taken[0].revision,
      token,
    };
  }

  /** Gives the plan back after a failed addition, unless it changed since. */
  async releaseAddition(
    workspaceId: string,
    id: string,
    claim: {
      previousStatus: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED';
      revision: number;
      token: string;
    },
  ) {
    await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        status: 'RESCHEDULING',
        claimType: 'ADDITION',
        claimToken: claim.token,
      },
      data: {
        status: claim.previousStatus,
        claimType: null,
        claimToken: null,
        claimPreviousStatus: null,
      },
    });
  }

  async claimRescheduling(
    workspaceId: string,
    id: string,
    replacement?: CreateCrossPromotionPlanDto,
    db: Pick<Prisma.TransactionClient, 'crossPromotionPlan'> = this.prisma,
  ) {
    const interruptedBefore = new Date(Date.now() - RESCHEDULING_TIMEOUT_MS);
    const [claimed] = await db.crossPromotionPlan.updateManyAndReturn({
      where: {
        id,
        workspaceId,
        OR: [
          { status: { in: ['DRAFT', 'SCHEDULED', 'ACTIVE'] } },
          ...(replacement
            ? [
                {
                  status: 'RESCHEDULING' as const,
                  AND: [
                    {
                      OR: [{ claimType: null }, { claimType: 'RESCHEDULING' }],
                    },
                  ],
                  OR: [
                    { lastError: { not: null } },
                    { updatedAt: { lt: interruptedBefore } },
                  ],
                },
              ]
            : []),
        ],
      },
      data: {
        ...(replacement && {
          ...replacementPlanFields(replacement),
          partnerTelegramUsername:
            replacement.partnerTelegramUsername?.trim() || null,
          nextDueAt: firstLifecycleAt(replacement),
          baselineTargetCounters: [],
          baselinePublisherSubscribers: [],
        }),
        status: 'RESCHEDULING',
        claimType: 'RESCHEDULING',
        claimToken: randomUUID(),
        claimPreviousStatus: null,
        scheduledBotConfirmationSentAt: null,
        lastError: null,
      },
      select: { revision: true },
    });
    if (!claimed) {
      throw saveRefusal('CROSS_PROMOTION_PLAN_HELD');
    }
    return claimed.revision;
  }

  /**
   * What a rescheduling job must remove: the plan's linked posts that still
   * exist and which of them Telegram holds. Null when the plan is gone.
   */
  async cleanupState(workspaceId: string, id: string) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: { status: true, revision: true, placementPostIds: true },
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
    const existing = new Set(posts.map(({ id: postId }) => postId));
    const remote = posts
      .filter(
        (post) =>
          post.status === 'PUBLISHED' ||
          post.telegramMessageIds.length > 0 ||
          post.telegramScheduledMessageIds.length > 0 ||
          post.telegramRemoteStatus === 'AUTO_DELETED',
      )
      .map(({ id: postId }) => postId);
    return {
      status: row.status,
      revision: row.revision,
      placements: linked.filter(({ managedPostId }) =>
        existing.has(managedPostId),
      ),
      remotePostIds: remote,
      /** Posts being sent right now: their outcome is not known yet. */
      inFlightPostIds: posts
        .filter((post) => post.status === 'PUBLISHING')
        .map(({ id: postId }) => postId),
    };
  }

  /**
   * The old posts are gone: the plan becomes a draft without placements and
   * keeps the new intent saved when it was taken. False when the plan was
   * changed since (another revision or status).
   */
  async finishCleanup(workspaceId: string, id: string, revision: number) {
    const { count } = await this.prisma.crossPromotionPlan.updateMany({
      where: { id, workspaceId, status: 'RESCHEDULING', revision },
      data: {
        placementPostIds: [] as unknown as Prisma.InputJsonValue,
        status: 'DRAFT',
        lastError: null,
      },
    });
    return count === 1;
  }

  async markRescheduling(
    workspaceId: string,
    id: string,
    lastError: string | null,
    claim?: { revision: number; cleanupPending?: boolean },
  ) {
    const updated = await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        ...(claim && { status: 'RESCHEDULING', revision: claim.revision }),
      },
      data: {
        status: claim?.cleanupPending ? 'RESCHEDULING' : 'DRAFT',
        lastError,
      },
    });
    if (!updated.count)
      throw new NotFoundException('Cross-promotion plan not found');
  }

  async saveReschedulingPlacements(
    workspaceId: string,
    id: string,
    placements: ScheduledPlacement[],
    revision: number,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const updated = await tx.crossPromotionPlan.update({
      where: { id, workspaceId, status: 'RESCHEDULING', revision },
      data: {
        placementPostIds: placements as unknown as Prisma.InputJsonValue,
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
