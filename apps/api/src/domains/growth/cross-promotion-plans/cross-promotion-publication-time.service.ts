import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { WorkspaceService } from '../../../common/workspace.service';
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
  withPublisherSlot,
  type PublisherTimeChange,
} from './cross-promotion-publication-times';

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

type Move = PublisherTimeChange & {
  /** Present when a scheduled Telegram post must be moved. */
  managedPostId: string | null;
};

const latest = (...values: (string | null | undefined)[]) => {
  const times = values.flatMap((value) => (value ? [Date.parse(value)] : []));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
};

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
      select: { publicationPost: true, placementPostIds: true },
    });
    if (!row) return;
    const { changed } = publisherTimeChanges(
      row.publicationPost as CrossPromotionPlacementPost,
      dto.publicationPost,
    );
    const placements = json<ScheduledPost[]>(row.placementPostIds, []);
    const postIds = changed.flatMap(
      (slot) => slotPlacement(placements, slot)?.managedPostId ?? [],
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
    if (unsent)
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
      row.publicationPost as CrossPromotionPlacementPost,
      dto.publicationPost,
    );
    if (!sameSlots)
      throw new BadRequestException(
        'Channels, formats or partner placements changed. Move publication times separately from other schedule changes.',
      );
    if (!changed.length) return this.readService.shape(workspaceId, row);
    const moves = await this.preflight(workspaceId, row, changed);
    for (const move of moves) {
      let failure: Error | null = null;
      if (move.managedPostId) {
        try {
          await this.telegramChannels.scheduleManagedPost(
            userId,
            move.placement.telegramChannelId,
            move.managedPostId,
            { scheduledAt: move.placement.scheduledAt },
          );
        } catch (error) {
          failure =
            error instanceof Error ? error : new Error('Rescheduling failed');
        }
      }
      await this.recordSlot(workspaceId, id, move, failure);
      if (failure) throw failure;
    }
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    const saved = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    return this.readService.shape(workspaceId, saved ?? row);
  }

  /** Validate every slot before the first remote change. */
  private async preflight(
    workspaceId: string,
    row: { status: string; placementPostIds: unknown },
    changed: PublisherTimeChange[],
  ): Promise<Move[]> {
    const placements = json<ScheduledPost[]>(row.placementPostIds, []);
    const linked = changed.map((slot) => slotPlacement(placements, slot));
    const postIds = linked.flatMap((item) => item?.managedPostId ?? []);
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: { workspaceId, id: { in: postIds } },
      select: { id: true, status: true, telegramChannelId: true },
    });
    const byId = new Map(posts.map((post) => [post.id, post]));
    const now = Date.now();
    return changed.map((slot, index) => {
      const at = Date.parse(slot.placement.scheduledAt);
      if (!Number.isFinite(at))
        throw new BadRequestException('Publication time is invalid');
      const post = byId.get(linked[index]?.managedPostId ?? '');
      const placement = movedPlacement(slot.previous, at);
      // Nothing waits in Telegram: only the recorded time is corrected.
      if (!post || post.status === 'PUBLISHED')
        return { ...slot, placement, managedPostId: null };
      const channelId = slot.placement.telegramChannelId;
      if (post.status !== 'SCHEDULED' || post.telegramChannelId !== channelId)
        throw new BadRequestException(
          `The publication in ${channelId} is being sent or has failed, so its time cannot be moved. Check it in Telegram Posts.`,
        );
      if (row.status === 'COMPLETED' || at <= now)
        throw new BadRequestException(
          'A scheduled publication can only be moved to a future time',
        );
      if (Date.parse(slot.previous.scheduledAt) <= now + 60_000)
        throw new BadRequestException(
          `The publication in ${channelId} is about to be sent and can no longer be moved`,
        );
      return { ...slot, placement, managedPostId: post.id };
    });
  }

  /**
   * Store one slot from a fresh read under the plan lock. A Telegram move is
   * mirrored from the managed post itself, so a failed, uncertain or
   * concurrent outcome never leaves the plan with a time Telegram lacks.
   */
  private async recordSlot(
    workspaceId: string,
    id: string,
    move: Move,
    failure: Error | null,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await acquirePostgresTransactionLock(tx, `cross-promotion-plan:${id}`);
      const plan = await tx.crossPromotionPlan.findFirst({
        where: { id, workspaceId },
        select: {
          status: true,
          publicationPost: true,
          scheduledAt: true,
          nextDueAt: true,
          trackingEndsAt: true,
        },
      });
      // A full replacement owns the plan and rewrites every slot itself.
      if (
        !plan ||
        plan.status === 'RESCHEDULING' ||
        plan.status === 'CANCELLED'
      )
        return;
      const placement = move.managedPostId
        ? await this.observedPlacement(tx, workspaceId, move, Boolean(failure))
        : move.placement;
      const lastError = failure?.message ?? null;
      if (!placement) {
        await tx.crossPromotionPlan.update({
          where: { id },
          data: { lastError },
        });
        return;
      }
      const post = withPublisherSlot(
        plan.publicationPost as CrossPromotionPlacementPost,
        { publicationId: move.publicationId, placement },
      );
      const movedAt = new Date(placement.scheduledAt);
      const deleteAt = placement.deleteAt ? new Date(placement.deleteAt) : null;
      await tx.crossPromotionPlan.update({
        where: { id },
        data: {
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
          lastError,
        },
      });
    });
  }

  private async observedPlacement(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    move: Move,
    failed: boolean,
  ): Promise<CrossPromotionChannelPlacementInput | null> {
    const post = await tx.telegramManagedPost.findFirst({
      where: { id: move.managedPostId!, workspaceId },
      select: { scheduledAt: true, telegramRemoteStatus: true },
    });
    const at = post?.scheduledAt?.getTime();
    if (at === undefined) return null;
    const uncertain = failed && post?.telegramRemoteStatus === 'UNKNOWN';
    if (!uncertain && at === Date.parse(move.previous.scheduledAt)) return null;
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
