import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CrossPromotionPlanStatus } from '@prisma/client';
import type { CrossPromotionPlacementPost } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import type { CreateCrossPromotionPlanDto } from './dto';
import type { ScheduledPost } from './cross-promotion-placement-input';
import {
  earliestPublisherAt,
  publisherTimeChanges,
  slotPlacement,
  withPublisherSlot,
} from './cross-promotion-publication-times';

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

/**
 * Moves already scheduled partner-post publications to a new time. The plan
 * stores a slot's new time only after Telegram scheduling of that exact
 * managed post succeeded, so the plan never claims a time Telegram lacks.
 */
@Injectable()
export class CrossPromotionPublicationTimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly readService: CrossPromotionPlanReadService,
    private readonly plans: CrossPromotionPlansService,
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
    const published = postIds.length
      ? await this.prisma.telegramManagedPost.count({
          where: { workspaceId, id: { in: postIds }, status: 'PUBLISHED' },
        })
      : 0;
    if (published < changed.length)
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
    if (row.status !== 'SCHEDULED' && row.status !== 'ACTIVE')
      throw new BadRequestException(
        'Only a scheduled or active promotion can move its publications',
      );
    const stored = row.publicationPost as CrossPromotionPlacementPost;
    const { sameSlots, changed } = publisherTimeChanges(
      stored,
      dto.publicationPost,
    );
    if (!sameSlots)
      throw new BadRequestException(
        'Channels or publications changed. Move publication times separately from other schedule changes.',
      );
    if (!changed.length) return this.readService.shape(workspaceId, row);
    const moves = await this.preflight(
      workspaceId,
      row.placementPostIds,
      changed,
    );

    await this.plans.claimRescheduling(userId, id);
    let current = stored;
    let nextDueAt = row.nextDueAt;
    const persist = (
      status: CrossPromotionPlanStatus,
      lastError: string | null,
    ) =>
      this.prisma.crossPromotionPlan.updateMany({
        where: { id, workspaceId, status: 'RESCHEDULING' },
        data: {
          publicationPost: current,
          scheduledAt: earliestPublisherAt(current) ?? row.scheduledAt,
          nextDueAt,
          status,
          lastError,
        },
      });
    try {
      for (const { slot, managedPostId } of moves) {
        await this.telegramChannels.scheduleManagedPost(
          userId,
          slot.placement.telegramChannelId,
          managedPostId,
          { scheduledAt: slot.placement.scheduledAt },
        );
        current = withPublisherSlot(current, slot);
        // Lifecycle work may run early and re-arm itself, but never late.
        const movedAt = new Date(slot.placement.scheduledAt);
        if (!nextDueAt || movedAt < nextDueAt) nextDueAt = movedAt;
        await persist('RESCHEDULING', null);
      }
    } catch (error) {
      await persist(
        row.status,
        error instanceof Error ? error.message : 'Rescheduling failed',
      ).catch(() => undefined);
      throw error;
    }
    await persist(row.status, null);
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    const saved = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    return this.readService.shape(workspaceId, saved ?? row);
  }

  /** Validate every slot before the first remote change. */
  private async preflight(
    workspaceId: string,
    placementPostIds: unknown,
    changed: ReturnType<typeof publisherTimeChanges>['changed'],
  ) {
    const placements = json<ScheduledPost[]>(placementPostIds, []);
    const now = Date.now();
    const moves = changed.map((slot) => {
      const at = Date.parse(slot.placement.scheduledAt);
      if (!Number.isFinite(at) || at <= now)
        throw new BadRequestException(
          'A publication can only be moved to a future time',
        );
      const placement = slotPlacement(placements, slot);
      if (!placement)
        throw new BadRequestException(
          'This publication has no Telegram post to move. Replace the promotion to create it.',
        );
      return { slot, managedPostId: placement.managedPostId };
    });
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        id: { in: moves.map((move) => move.managedPostId) },
      },
      select: { id: true, status: true, telegramChannelId: true },
    });
    const byId = new Map(posts.map((post) => [post.id, post]));
    const blocked = moves.filter(({ slot, managedPostId }) => {
      const post = byId.get(managedPostId);
      return (
        post?.status !== 'SCHEDULED' ||
        post.telegramChannelId !== slot.placement.telegramChannelId
      );
    });
    if (blocked.length)
      throw new BadRequestException(
        `The publication in ${blocked.map(({ slot }) => slot.placement.telegramChannelId).join(', ')} is not scheduled in Telegram (it is already sent, sending or failed), so its time cannot be moved.`,
      );
    return moves;
  }
}
