import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
  CrossPromotionPublicationChannelMove,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { managedPostMoveAllowlist } from '../../../config/deployment-config';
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
    const allowed = managedPostMoveAllowlist();
    if (!allowed.workspaceIds.has(workspaceId))
      throw new ForbiddenException('Moves are not enabled yet');
    // Telegram keeps whole seconds; the plan records what is requested.
    const to = new Date(Math.floor(input.to.getTime() / 1000) * 1000);
    const { from } = input;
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
        .filter((placement) => +new Date(placement.scheduledAt) === +from)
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
    // Every channel must be allowed: Test 2 shares its workspace with real
    // channels.
    if (posts.some((post) => !allowed.channelIds.has(post.telegramChannelId)))
      throw new ForbiddenException('Moves are not enabled yet');

    const results: CrossPromotionPublicationChannelMove[] = [];
    let shaped: Awaited<ReturnType<typeof this.recordTimes>> | undefined;
    try {
      for (const post of posts) {
        const outcome = await this.moves
          .request({ workspaceId, postId: post.managedPostId, from, to })
          .catch(async (error: unknown) => {
            // A request refused before any channel moved (the ten-minute
            // margin, an invalid time) is the caller's error.
            if (error instanceof BadRequestException && !results.length)
              throw error;
            if (error instanceof HttpException) return message(error);
            // Unknown: the intent may be stored. The post itself tells.
            return (await this.requested(workspaceId, post.managedPostId, to))
              ? {
                  state: 'PENDING' as const,
                  scheduledAt: null,
                  error: message(error),
                }
              : message(error);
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
          targetAt: to.toISOString(),
        });
      }
    } finally {
      // Whatever ends the loop, the plan shows what was already requested.
      const accepted = results
        .filter((result) => result.state !== 'REFUSED')
        .map((result) => result.telegramChannelId);
      if (accepted.length)
        shaped = await this.recordTimes(workspaceId, planId, publicationId, {
          channels: new Set(accepted),
          from,
          to,
        });
    }
    shaped ??= await this.recordTimes(workspaceId, planId, publicationId, {
      channels: new Set(),
      from,
      to,
    });
    const refused = results.filter((result) => result.state === 'REFUSED');
    if (!refused.length) return { plan: shaped, channels: results };
    throw new ConflictException({
      message: `Telegram did not move the post in ${refused.length} of ${results.length} channels.`,
      plan: shaped,
      channels: results,
    });
  }

  /** Whether the post holds this move (a stored intent, or a LOCAL time). */
  private async requested(workspaceId: string, postId: string, to: Date) {
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId },
      select: { scheduleTargetAt: true, scheduledAt: true },
    });
    return (
      post?.scheduleTargetAt?.getTime() === to.getTime() ||
      (!post?.scheduleTargetAt && post?.scheduledAt?.getTime() === to.getTime())
    );
  }

  /**
   * The plan shows the new time for the accepted channels still at `from`.
   * The deletion moves with it, so the post stays up as long as planned, and
   * the plan's own time and lifecycle wake follow.
   */
  private async recordTimes(
    workspaceId: string,
    planId: string,
    publicationId: string,
    { channels, from, to }: { channels: Set<string>; from: Date; to: Date },
  ) {
    for (let attempt = 1; ; attempt += 1) {
      const row = await this.prisma.crossPromotionPlan.findFirstOrThrow({
        where: { id: planId, workspaceId },
      });
      if (!channels.size) return this.readService.shape(workspaceId, row);
      const post = row.publicationPost as CrossPromotionPlacementPost;
      const shift = (placement: CrossPromotionChannelPlacementInput) =>
        channels.has(placement.telegramChannelId) &&
        +new Date(placement.scheduledAt) === +from
          ? {
              ...placement,
              scheduledAt: to.toISOString(),
              deleteAt: placement.deleteAt
                ? new Date(
                    Date.parse(placement.deleteAt) + (+to - +from),
                  ).toISOString()
                : placement.deleteAt,
            }
          : placement;
      const publisherPublications = post.publisherPublications?.map((item) =>
        item.id !== publicationId
          ? item
          : { ...item, placements: item.placements.map(shift) },
      );
      const times = (publisherPublications ?? [])
        .flatMap((item) => item.placements)
        .map((placement) => Date.parse(placement.scheduledAt))
        .filter(Number.isFinite);
      const written = await this.prisma.crossPromotionPlan.updateMany({
        where: { id: planId, workspaceId, updatedAt: row.updatedAt },
        data: {
          publicationPost: {
            ...post,
            publisherPublications,
            // The legacy mirror stays in step with the publications.
            ...(post.publisherPlacements && {
              publisherPlacements: post.publisherPlacements.map(shift),
            }),
          },
          // The lifecycle only looks at a plan once its nextDueAt has come:
          // a post moved earlier must wake it at the new time, so the
          // publication is confirmed and deleted on the new schedule.
          nextDueAt: row.nextDueAt && row.nextDueAt < to ? row.nextDueAt : to,
          ...(times.length && { scheduledAt: new Date(Math.min(...times)) }),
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
