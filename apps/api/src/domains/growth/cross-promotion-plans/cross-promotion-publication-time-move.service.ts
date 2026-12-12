import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionPublicationChannelMove,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { managedPostMoveWorkspaceIds } from '../../../config/deployment-config';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramManagedPostMoveRequestService } from '../../telegram/telegram-channels/telegram-managed-post-move-request.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import type { ScheduledPost } from './cross-promotion-placement-input';

/** A competing plan edit between the read and the write: read again. */
const PLAN_WRITE_ATTEMPTS = 3;

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'The move failed';

/**
 * Moves one publication of a VP plan: every channel post scheduled at
 * `from` gets a move request to `to` (level-triggered, see
 * docs/telegram/PUBLICATION_RELIABILITY.md), and the plan shows `to` for the
 * channels whose request was accepted. Each channel's post moves on its own;
 * a refusal of one channel never undoes another.
 */
@Injectable()
export class CrossPromotionPublicationTimeMoveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspaceService,
    private readonly readService: CrossPromotionPlanReadService,
    private readonly moves: TelegramManagedPostMoveRequestService,
  ) {}

  async move(
    userId: string,
    planId: string,
    publicationId: string,
    input: { from: Date; to: Date },
  ) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    // Until the W4 check on the authorized test channel (R1b3b removes it).
    if (!managedPostMoveWorkspaceIds().has(workspaceId))
      throw new ForbiddenException('Moves are not enabled yet');
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: { id: planId, workspaceId },
      select: { status: true, placementPostIds: true, publicationPost: true },
    });
    if (!plan) throw new NotFoundException('Cross-promotion plan not found');
    if (plan.status === 'CANCELLED' || plan.status === 'RESCHEDULING')
      throw new ConflictException('This promotion is being changed or ended');
    const publication = (
      plan.publicationPost as CrossPromotionPlacementPost
    ).publisherPublications?.find((item) => item.id === publicationId);
    if (!publication)
      throw new NotFoundException('Partner post publication not found');
    const channels = new Set(
      publication.placements
        .filter((placement) => +new Date(placement.scheduledAt) === +input.from)
        .map((placement) => placement.telegramChannelId),
    );
    const posts = (plan.placementPostIds as ScheduledPost[]).filter(
      (post) =>
        post.publicationId === publicationId &&
        channels.has(post.telegramChannelId),
    );
    if (!posts.length)
      throw new ConflictException(
        'The publication is no longer at this time; reload and try again.',
      );

    const results: CrossPromotionPublicationChannelMove[] = [];
    for (const post of posts) {
      const outcome = await this.moves
        .request({ workspaceId, postId: post.managedPostId, ...input })
        .catch((error: unknown) => {
          // A request refused before any channel moved (the ten-minute
          // margin, an invalid time) is the caller's error.
          if (error instanceof BadRequestException && !results.length)
            throw error;
          if (!(error instanceof HttpException)) throw error;
          return message(error);
        });
      results.push({
        telegramChannelId: post.telegramChannelId,
        managedPostId: post.managedPostId,
        ...(typeof outcome === 'string'
          ? { state: 'REFUSED', scheduledAt: null, error: outcome }
          : {
              state: outcome.state,
              scheduledAt: outcome.scheduledAt?.toISOString() ?? null,
              error: outcome.error,
            }),
        targetAt: input.to.toISOString(),
      });
    }

    const accepted = results.filter((result) => result.state !== 'REFUSED');
    const shaped = await this.recordTimes(
      workspaceId,
      planId,
      publicationId,
      new Set(accepted.map((result) => result.telegramChannelId)),
      input.to,
    );
    if (accepted.length === results.length)
      return { plan: shaped, channels: results };
    throw new ConflictException({
      message: `Telegram did not move the post in ${results.length - accepted.length} of ${results.length} channels.`,
      plan: shaped,
      channels: results,
    });
  }

  /** The plan shows the new time for the accepted channels. */
  private async recordTimes(
    workspaceId: string,
    planId: string,
    publicationId: string,
    channels: Set<string>,
    to: Date,
  ) {
    for (let attempt = 1; ; attempt += 1) {
      const row = await this.prisma.crossPromotionPlan.findFirstOrThrow({
        where: { id: planId, workspaceId },
      });
      if (!channels.size) return this.readService.shape(workspaceId, row);
      const post = row.publicationPost as CrossPromotionPlacementPost;
      const publicationPost = {
        ...post,
        publisherPublications: post.publisherPublications?.map((item) =>
          item.id !== publicationId
            ? item
            : {
                ...item,
                placements: item.placements.map((placement) =>
                  channels.has(placement.telegramChannelId)
                    ? { ...placement, scheduledAt: to.toISOString() }
                    : placement,
                ),
              },
        ),
      };
      const written = await this.prisma.crossPromotionPlan.updateMany({
        where: { id: planId, workspaceId, updatedAt: row.updatedAt },
        data: {
          publicationPost,
        },
      });
      if (written.count === 1) {
        notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
        const saved = await this.prisma.crossPromotionPlan.findFirstOrThrow({
          where: { id: planId, workspaceId },
        });
        return this.readService.shape(workspaceId, saved);
      }
      if (attempt === PLAN_WRITE_ATTEMPTS)
        throw new ConflictException(
          'The promotion changed meanwhile; the posts were moved, reload to see them.',
        );
    }
  }
}
