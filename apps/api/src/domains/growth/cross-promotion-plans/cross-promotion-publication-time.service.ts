import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CROSS_PROMOTION_MOVE_NEEDS_REPLACEMENT,
  type CrossPromotionChannelPlacementInput,
  type CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { badRequest } from '../../../common/http/structured-http-error';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import type { CreateCrossPromotionPlanDto } from './dto';
import type { ScheduledPost } from './cross-promotion-placement-input';
import {
  earliestPublisherAt,
  movedPlacement,
  publisherTimeChanges,
  slotPlacement,
  withExplicitPublisherSlots,
  withPublisherSlot,
  type PublisherTimeChange,
} from './cross-promotion-publication-times';

const MIN_LEAD_MS = 60_000;

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

const latest = (...values: (string | null | undefined)[]) => {
  const times = values.flatMap((value) => (value ? [Date.parse(value)] : []));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
};

type Move = PublisherTimeChange & {
  /** Present when a scheduled Telegram post must be moved. */
  managedPostId: string | null;
};

type PlanSlots = {
  publicationPost: unknown;
  publisherChannelIds: string[];
  scheduledAt: Date;
};

const storedPost = (plan: PlanSlots) =>
  withExplicitPublisherSlots(
    plan.publicationPost as CrossPromotionPlacementPost,
    plan.publisherChannelIds,
    plan.scheduledAt.toISOString(),
  );

/**
 * Moves partner-post publications to a new time. A scheduled post is moved in
 * Telegram through the managed-post scheduler (atomic claims, native
 * replacement); the plan then mirrors the time the managed post really has.
 * Already sent or postless slots only correct the recorded time.
 */
@Injectable()
export class CrossPromotionPublicationTimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly readService: CrossPromotionPlanReadService,
    private readonly telegramChannels: TelegramChannelsService,
  ) {}

  /** A metadata-only save must never change the time of an unsent post. */
  async assertNoUnsentTimeChange(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: {
        publicationPost: true,
        placementPostIds: true,
        publisherChannelIds: true,
        scheduledAt: true,
      },
    });
    if (!row) return;
    const { changed } = publisherTimeChanges(
      storedPost(row),
      dto.publicationPost,
    );
    const placements = json<ScheduledPost[]>(row.placementPostIds, []);
    const links = changed.map((slot) => slotPlacement(placements, slot));
    const postIds = links.flatMap((link) =>
      link && link !== 'ambiguous' ? [link.managedPostId] : [],
    );
    const unsent = postIds.length
      ? await this.prisma.telegramManagedPost.count({
          where: {
            workspaceId,
            id: { in: postIds },
            status: { not: 'PUBLISHED' },
          },
        })
      : 0;
    if (unsent || links.includes('ambiguous'))
      throw new BadRequestException(
        'A publication that has not been sent yet must be moved in Telegram. Save the new time without other changes.',
      );
  }

  async move(userId: string, id: string, dto: CreateCrossPromotionPlanDto) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    if (!['SCHEDULED', 'ACTIVE', 'COMPLETED'].includes(row.status))
      throw new BadRequestException(
        'This promotion cannot move its publications now',
      );
    const { sameSlots, changed } = publisherTimeChanges(
      storedPost(row),
      dto.publicationPost,
    );
    if (!sameSlots)
      throw new BadRequestException(
        'Channels, formats or partner placements changed. Move publication times separately from other schedule changes.',
      );
    if (!changed.length) return this.readService.shape(workspaceId, row);
    const moves = await this.preflight(
      workspaceId,
      row.placementPostIds,
      changed,
    );
    try {
      for (const move of moves) await this.apply(userId, workspaceId, id, move);
    } finally {
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    }
    const saved = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    return this.readService.shape(workspaceId, saved ?? row);
  }

  private async apply(
    userId: string,
    workspaceId: string,
    id: string,
    move: Move,
  ) {
    const { publicationId, previous } = move;
    if (!move.managedPostId)
      return this.recordSlot(
        workspaceId,
        id,
        publicationId,
        () => Promise.resolve(move.placement),
        null,
      );
    const managedPostId = move.managedPostId;
    // Widen auto-delete before Telegram sees the move: a crash before the
    // observed outcome is recorded must not delete a post before it runs.
    await this.recordSlot(
      workspaceId,
      id,
      publicationId,
      () =>
        Promise.resolve({
          ...previous,
          deleteAt: latest(previous.deleteAt, move.placement.deleteAt),
        }),
      null,
    );
    let failure: Error | null = null;
    try {
      await this.telegramChannels.scheduleManagedPost(
        userId,
        move.placement.telegramChannelId,
        managedPostId,
        { scheduledAt: move.placement.scheduledAt },
      );
    } catch (error) {
      failure =
        error instanceof Error ? error : new Error('Rescheduling failed');
    }
    await this.recordSlot(
      workspaceId,
      id,
      publicationId,
      (tx) =>
        this.observedPlacement(
          tx,
          workspaceId,
          managedPostId,
          move,
          Boolean(failure),
        ),
      failure?.message ?? null,
    );
    if (failure) throw failure;
  }

  /** Validate every slot before the first remote change. */
  private async preflight(
    workspaceId: string,
    placementPostIds: unknown,
    changed: PublisherTimeChange[],
  ): Promise<Move[]> {
    const placements = json<ScheduledPost[]>(placementPostIds, []);
    const links = changed.map((slot) => slotPlacement(placements, slot));
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        id: {
          in: links.flatMap((link) =>
            link && link !== 'ambiguous' ? [link.managedPostId] : [],
          ),
        },
      },
      select: {
        id: true,
        status: true,
        telegramChannelId: true,
        scheduledAt: true,
      },
    });
    const byId = new Map(posts.map((post) => [post.id, post]));
    const now = Date.now();
    return changed.map((slot, index) => {
      const at = Date.parse(slot.placement.scheduledAt);
      const channelId = slot.placement.telegramChannelId;
      const link = links[index];
      if (!Number.isFinite(at))
        throw new BadRequestException('Publication time is invalid');
      if (link === 'ambiguous')
        throw new BadRequestException(
          `The Telegram post of this publication in ${channelId} cannot be identified. Replace the publication instead.`,
        );
      const post = link ? byId.get(link.managedPostId) : undefined;
      // Nothing waits in Telegram: only the recorded time is corrected and
      // the real auto-delete stays where it was.
      const recordOnly = {
        ...slot,
        placement: {
          ...slot.previous,
          scheduledAt: new Date(at).toISOString(),
        },
        managedPostId: null,
      };
      if (!post) return recordOnly;
      if (post.status === 'PUBLISHED') {
        if (at > now)
          throw new BadRequestException(
            'A sent publication can only record a past time',
          );
        return recordOnly;
      }
      if (post.status === 'FAILED' || post.status === 'DRAFT')
        throw badRequest(
          CROSS_PROMOTION_MOVE_NEEDS_REPLACEMENT,
          `The publication in ${channelId} has no live Telegram schedule and must be scheduled again.`,
        );
      if (post.status !== 'SCHEDULED' || post.telegramChannelId !== channelId)
        throw new BadRequestException(
          `The publication in ${channelId} is being sent, so its time cannot be moved. Check it in Telegram Posts.`,
        );
      if (at < now + MIN_LEAD_MS)
        throw new BadRequestException(
          'A scheduled publication can only be moved at least one minute ahead',
        );
      if ((post.scheduledAt?.getTime() ?? 0) <= now + MIN_LEAD_MS)
        throw new BadRequestException(
          `The publication in ${channelId} is about to be sent and can no longer be moved`,
        );
      return {
        ...slot,
        placement: movedPlacement(slot.previous, at),
        managedPostId: post.id,
      };
    });
  }

  /**
   * Store one slot from a fresh read while holding the plan row, so plan
   * writers wait instead of overwriting it with a stale copy. A full
   * replacement (RESCHEDULING) owns every slot and is left alone.
   */
  private async recordSlot(
    workspaceId: string,
    id: string,
    publicationId: string,
    resolve: (
      tx: Prisma.TransactionClient,
    ) => Promise<CrossPromotionChannelPlacementInput | null>,
    lastError: string | null,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT 1 FROM "CrossPromotionPlan" WHERE "id" = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`,
      );
      const plan = await tx.crossPromotionPlan.findFirst({
        where: { id, workspaceId },
        select: {
          publicationPost: true,
          publisherChannelIds: true,
          scheduledAt: true,
          nextDueAt: true,
          trackingEndsAt: true,
        },
      });
      if (!plan) return;
      const placement = await resolve(tx);
      let data: Prisma.CrossPromotionPlanUpdateManyMutationInput = {
        lastError,
      };
      if (placement) {
        const post = withPublisherSlot(storedPost(plan), {
          publicationId,
          placement,
        });
        const movedAt = new Date(placement.scheduledAt);
        const deleteAt = placement.deleteAt
          ? new Date(placement.deleteAt)
          : null;
        data = {
          ...data,
          publicationPost: post,
          scheduledAt: earliestPublisherAt(post) ?? plan.scheduledAt,
          // Lifecycle work may run early and re-arm itself, but never late.
          nextDueAt:
            plan.nextDueAt && plan.nextDueAt < movedAt
              ? plan.nextDueAt
              : movedAt,
          trackingEndsAt:
            plan.trackingEndsAt && deleteAt && deleteAt > plan.trackingEndsAt
              ? deleteAt
              : plan.trackingEndsAt,
        };
      }
      await tx.crossPromotionPlan.updateMany({
        where: {
          id,
          workspaceId,
          status: { notIn: ['RESCHEDULING', 'CANCELLED'] },
        },
        data,
      });
    });
  }

  private async observedPlacement(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    managedPostId: string,
    move: Move,
    failed: boolean,
  ): Promise<CrossPromotionChannelPlacementInput | null> {
    const post = await tx.telegramManagedPost.findFirst({
      where: { id: managedPostId, workspaceId },
      select: { scheduledAt: true, telegramRemoteStatus: true },
    });
    const at = post?.scheduledAt?.getTime();
    if (at === undefined) return null;
    const uncertain = failed && post?.telegramRemoteStatus === 'UNKNOWN';
    const observed = movedPlacement(move.previous, at);
    // Until reconciliation proves which schedule Telegram kept, auto-delete
    // must not fire before either possible publication has run its course.
    return uncertain
      ? {
          ...observed,
          deleteAt: latest(
            observed.deleteAt,
            move.placement.deleteAt,
            move.previous.deleteAt,
          ),
        }
      : observed;
  }
}
