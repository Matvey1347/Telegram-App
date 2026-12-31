import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { CrossPromotionPlacementPost } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import {
  CreateCrossPromotionPlanDto,
  SaveCrossPromotionPlacementsDto,
  type ScheduleCrossPromotionPlanDto,
} from './dto';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import {
  firstLifecycleAt,
  publisherPlacements,
  replacementPlanFields,
  RESCHEDULING_TIMEOUT_MS,
  validatePlanInput,
} from './cross-promotion-plan-input';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';
import {
  addedUnsentSlots,
  checkHistoricalSave,
} from './cross-promotion-unsent-slot-guard';
import { saveRefusal } from './cross-promotion-save-refusal';
import type { CompletedSaveAddition } from './cross-promotion-completed-save';
import { claimAddition } from './cross-promotion-addition-claim';
import { planUnavailable, underPlanLock } from './cross-promotion-plan-lock';
import { isDebtOnlySchedule } from './cross-promotion-debt-only';
import { validatePendingPlacements } from './cross-promotion-pending-placement';
import {
  channelReplacement,
  publicationReplacement,
} from './cross-promotion-placement-mappers';
import {
  acceptedStatuses,
  CrossPromotionPlacementReadStore,
} from './cross-promotion-placement-read.store';

export { acceptedStatuses };

/** Other writers may change a held plan; more collisions than this is a fault. */
const MAX_LINK_ATTEMPTS = 5;

/** Who holds a plan in RESCHEDULING: a job by revision, a channel change by token. */
export type ReschedulingClaim = (
  | { revision: number; token?: undefined }
  | { token: string; revision?: undefined }
) & { cleanupPending?: boolean };

export class CrossPromotionPlanPlacementStore extends CrossPromotionPlacementReadStore {
  constructor(
    prisma: PrismaService,
    private readonly readService: CrossPromotionPlanReadService,
    publicationPostResolver: CrossPromotionPublicationPostResolverService,
  ) {
    super(prisma, publicationPostResolver);
  }

  /** Start a deliberately deferred plan without reserving or creating a post. */
  async activateDebtOnly(workspaceId: string, id: string, claimToken?: string) {
    const changed = await underPlanLock(
      this.prisma,
      workspaceId,
      id,
      async (tx) => {
        const row = await tx.crossPromotionPlan.findFirst({
          where: {
            id,
            workspaceId,
            status: { in: ['DRAFT', 'SCHEDULED', 'ACTIVE'] },
            deferredOwnOnly: true,
          },
          select: {
            status: true,
            claimToken: true,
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
            revision: true,
            pendingPlacements: {
              where: { workspaceId, resolvedAt: null, dismissedAt: null },
              select: {
                clientId: true,
                side: true,
                placements: true,
                targetChannelId: true,
              },
            },
          },
        });
        if (!row) return false;
        // An interrupted zero-step job may resume after a user has added a post.
        if (row.status === 'SCHEDULED' || row.status === 'ACTIVE') return true;
        if (row.claimToken !== (claimToken ?? null)) return false;
        if (!Array.isArray(row.placementPostIds) || row.placementPostIds.length)
          return false;
        const dto = {
          ...row,
          scheduledAt: row.scheduledAt.toISOString(),
          trackingEndsAt: row.trackingEndsAt?.toISOString() ?? null,
        } as unknown as ScheduleCrossPromotionPlanDto;
        if (!isDebtOnlySchedule(dto)) return false;
        await validatePendingPlacements(
          tx as unknown as PrismaService,
          workspaceId,
          dto,
          { allowDeferredOwnOnly: true },
        );
        const normalized = await validatePlanInput(
          tx as unknown as PrismaService,
          workspaceId,
          dto,
          { allowDeferredOwnOnly: true },
        );
        const publishers = await tx.telegramChannel.findMany({
          where: { workspaceId, id: { in: normalized.publisherChannelIds } },
          select: { id: true, currentSubscribersCount: true },
        });
        const { count } = await tx.crossPromotionPlan.updateMany({
          where: {
            id,
            workspaceId,
            status: 'DRAFT',
            revision: row.revision,
            claimToken: claimToken ?? null,
            deferredOwnOnly: true,
            pendingPlacements: {
              some: {
                workspaceId,
                side: 'MINE',
                resolvedAt: null,
                dismissedAt: null,
              },
            },
          },
          data: {
            status: 'SCHEDULED',
            nextDueAt: firstLifecycleAt(dto) ?? row.scheduledAt,
            baselineTargetCounters: normalized.links.map((link) => ({
              inviteLinkId: link.id,
              joinedCount: link.joinedCount,
              requestedCount: link.requestedCount,
            })),
            baselinePublisherSubscribers: publishers.map((channel) => ({
              telegramChannelId: channel.id,
              subscribersCount: channel.currentSubscribersCount,
            })),
            lastError: null,
          },
        });
        return count === 1;
      },
    ).catch((error: unknown) => {
      if (error instanceof HttpException) throw error;
      throw planUnavailable(id, error);
    });
    if (changed)
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return changed ?? false;
  }

  /** A failed owner may expose recovery; an outdated job cannot mark a newer draft. */
  async noteDeferredFailure(
    workspaceId: string,
    id: string,
    claimToken?: string,
  ) {
    await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        status: 'DRAFT',
        deferredOwnOnly: true,
        claimToken: claimToken ?? null,
      },
      data: {
        lastError:
          'The promotion could not start. Check its post and link, then try again.',
      },
    });
  }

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
  async claimAddition(
    workspaceId: string,
    id: string,
    pendingId?: string,
    preserveError = false,
  ) {
    return claimAddition(
      this.prisma,
      workspaceId,
      id,
      pendingId,
      preserveError,
    );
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
    const { count } = await this.prisma.crossPromotionPlan.updateMany({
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
    // A pass that came meanwhile left the plan alone and planned no return.
    if (count) notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
  }

  async claimRescheduling(
    workspaceId: string,
    id: string,
    replacement?: CreateCrossPromotionPlanDto,
    db: Pick<Prisma.TransactionClient, 'crossPromotionPlan'> = this.prisma,
    claimToken: string = randomUUID(),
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
                      OR: [
                        { claimType: null },
                        { claimType: 'RESCHEDULING' },
                        { claimType: 'CHANNEL_RESCHEDULING' },
                      ],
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
        claimToken,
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
   * The old posts are gone: the plan becomes a draft without placements and
   * keeps the new intent saved when it was taken. False when the plan was
   * changed since (another revision or status).
   */
  async finishCleanup(workspaceId: string, id: string, revision: number) {
    const { count } = await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        status: 'RESCHEDULING',
        revision,
        OR: [{ claimType: null }, { claimType: 'RESCHEDULING' }],
      },
      data: {
        placementPostIds: [] as unknown as Prisma.InputJsonValue,
        status: 'DRAFT',
        lastError: null,
      },
    });
    return count === 1;
  }

  /**
   * Takes the plan to move or replace the post of one channel. The writes that
   * end this work check the returned token, not the revision: a new title or a
   * merged CRM contact changes the revision, but not who holds the plan.
   */
  async claimChannelRescheduling(workspaceId: string, id: string) {
    const claimToken = randomUUID();
    const { count } = await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        status: { in: ['DRAFT', 'SCHEDULED', 'ACTIVE'] },
      },
      data: {
        status: 'RESCHEDULING',
        claimType: 'CHANNEL_RESCHEDULING',
        claimToken,
        claimPreviousStatus: null,
        scheduledBotConfirmationSentAt: null,
        lastError: null,
      },
    });
    if (!count) throw saveRefusal('CROSS_PROMOTION_PLAN_HELD');
    return claimToken;
  }

  async markRescheduling(
    workspaceId: string,
    id: string,
    lastError: string | null,
    claim?: ReschedulingClaim,
  ) {
    const updated = await this.prisma.crossPromotionPlan.updateMany({
      where: {
        id,
        workspaceId,
        ...(claim && {
          status: 'RESCHEDULING',
          revision: claim.revision,
          claimToken: claim.token,
        }),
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
    const updated = await this.prisma.crossPromotionPlan.update({
      where: { id, workspaceId },
      data: {
        ...publicationReplacement(
          row,
          publicationId,
          dto,
          replacements,
          !status,
        ),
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
    claimToken: string,
  ) {
    const updated = await this.writeChannelReplacement(
      workspaceId,
      id,
      publicationId,
      channelId,
      dto,
      replacement,
      status,
      claimToken,
    );
    return this.readService.shape(workspaceId, updated);
  }

  /**
   * The same write without the read model. RESCHEDULING links the post and keeps
   * the claim: a slow read must not stand between a removed post and the new one.
   */
  async writeChannelReplacement(
    workspaceId: string,
    id: string,
    publicationId: string,
    channelId: string,
    dto: CreateCrossPromotionPlanDto,
    replacement: ScheduledPlacement,
    status: 'SCHEDULED' | 'ACTIVE' | 'RESCHEDULING',
    claimToken: string,
  ) {
    const held = {
      id,
      workspaceId,
      status: 'RESCHEDULING' as const,
      claimToken,
    };
    for (let attempt = 1; attempt <= MAX_LINK_ATTEMPTS; attempt += 1) {
      const row = await this.prisma.crossPromotionPlan.findFirst({
        where: held,
        select: {
          placementPostIds: true,
          publicationPost: true,
          revision: true,
        },
      });
      if (!row) break;
      const [updated] =
        await this.prisma.crossPromotionPlan.updateManyAndReturn({
          // The same claim with another revision: a neighbouring slot moved or
          // the title changed. Take that version instead of writing over it.
          where: { ...held, revision: row.revision },
          data: {
            ...channelReplacement(
              row,
              publicationId,
              channelId,
              dto,
              replacement,
            ),
            status,
            lastError: null,
          },
        });
      if (!updated) continue;
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
      return updated;
    }
    throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
  }

  /** Whether any plan leads to this post: a merge moves links to another one. */
  async linksPost(workspaceId: string, managedPostId: string) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        workspaceId,
        placementPostIds: { array_contains: [{ managedPostId }] },
      },
      select: { id: true },
    });
    return Boolean(row);
  }
}
