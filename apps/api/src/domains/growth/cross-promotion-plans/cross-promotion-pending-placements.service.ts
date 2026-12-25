import {
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  notFound,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import {
  checkPendingPublication,
  OPEN_PENDING,
  planWithPublication,
} from './cross-promotion-pending-placement';
import {
  assertFuturePublisherTimes,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';
import { rollbackPlacements } from './cross-promotion-placement-rollback';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import {
  publicScheduleFailure,
  saveRefusal,
} from './cross-promotion-save-refusal';
import type { AddCrossPromotionPendingPublicationDto } from './dto';

const closed = () =>
  new StructuredHttpException(HttpStatus.CONFLICT, {
    code: 'CROSS_PROMOTION_PENDING_CLOSED',
    message: 'This publication is no longer waiting for a post',
  });

/**
 * Adds the post of a publication that was left for later, or drops it. The
 * post goes the ordinary way of an added placement: under the plan's addition
 * claim, all channels or none. The publication carries the id of the pending
 * one and both are written together, so a repeated request adds nothing.
 */
@Injectable()
export class CrossPromotionPendingPlacementsService {
  private readonly logger = new Logger(
    CrossPromotionPendingPlacementsService.name,
  );
  private readonly publisher: CrossPromotionPlacementPublisher;

  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: CrossPromotionPlansService,
    private readonly readService: CrossPromotionPlanReadService,
    private readonly telegramChannels: TelegramChannelsService,
    systemPostGroups: TelegramSystemPostGroupsService,
  ) {
    this.publisher = new CrossPromotionPlacementPublisher(
      plans,
      telegramChannels,
      systemPostGroups,
    );
  }

  async addPublication(
    userId: string,
    planId: string,
    pendingId: string,
    dto: AddCrossPromotionPendingPublicationDto,
    /** Called before a post of ours is scheduled: refuses a caller who may not. */
    authorize: () => Promise<unknown>,
  ) {
    const workspaceId = await this.plans.workspaceIdOf(userId);
    const pending = await this.find(workspaceId, planId, pendingId);
    if (pending.resolvedAt) return this.plan(workspaceId, planId);
    if (pending.dismissedAt) throw closed();
    checkPendingPublication(pending, dto);
    const mine = pending.side === 'MINE';
    if (mine) {
      await authorize();
      assertFuturePublisherTimes(
        dto.placements.map((slot) => Date.parse(slot.scheduledAt)),
      );
    }
    const claim = await this.plans.claimAddition(userId, planId);
    const created: ScheduledPost[] = [];
    try {
      // Under the claim: a request that finished meanwhile has closed it.
      const current = await this.find(workspaceId, planId, pendingId);
      if (current.resolvedAt) {
        await this.plans.releaseAddition(userId, planId, claim);
        return await this.plan(workspaceId, planId);
      }
      if (current.dismissedAt) throw closed();
      if (await this.dropInterrupted(userId, workspaceId, current))
        throw new StructuredHttpException(HttpStatus.CONFLICT, {
          code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED',
          message:
            'An earlier attempt may have sent this post already. Check the channel in Telegram.',
        });
      const row = await this.prisma.crossPromotionPlan.findFirst({
        where: { id: planId, workspaceId, claimToken: claim.token },
      });
      if (!row) throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
      const next = planWithPublication(row, pending, dto);
      await this.plans.validateForScheduling(userId, next);
      const publication = next.publicationPost.publisherPublications?.find(
        (item) => item.id === pendingId,
      );
      if (mine && publication) {
        await this.plans.preflightAddition(
          userId,
          planId,
          next,
          claim,
          publication.placements.map((placement) => ({
            publicationId: pendingId,
            placement,
          })),
        );
        await this.publisher.schedulePosts(
          userId,
          {
            ...next,
            publicationPost: {
              ...next.publicationPost,
              publisherPublications: [publication],
            },
          },
          created,
          () => undefined,
          publication.placements.length,
          new AbortController().signal,
          false,
          undefined,
          undefined,
          // Remembered with the post itself: a process that stops here leaves
          // a trace, and the next attempt does not schedule a second post.
          (posts, tx) => this.remember(pendingId, posts, tx),
        );
      }
      return await this.plans.updateCompleted(userId, planId, next, {
        links: created,
        claim,
        pendingId,
      });
    } catch (error) {
      // The plan may have been written before the failure (a lost answer, a
      // failed read after it): posts it recorded are not taken back. When even
      // this cannot be read, the remembered posts wait for the next attempt.
      const state = await this.find(workspaceId, planId, pendingId).catch(
        () => null,
      );
      if (state && !state.resolvedAt) {
        await this.takeBack(userId, pendingId, created);
        await this.plans
          .releaseAddition(userId, planId, claim)
          .catch(() => undefined);
      }
      throw publicScheduleFailure(error);
    }
  }

  /** The publication is not needed any more: nothing goes out for it. */
  async dismiss(userId: string, planId: string, pendingId: string) {
    const workspaceId = await this.plans.workspaceIdOf(userId);
    const pending = await this.find(workspaceId, planId, pendingId);
    if (pending.dismissedAt) return this.plan(workspaceId, planId);
    if (pending.resolvedAt) throw closed();
    // Posts exist only while a request is adding them (then the claim refuses
    // this one) or after it stopped halfway: those must not go out any more.
    if (links(pending.placementPostIds).length) {
      const claim = await this.plans.claimAddition(userId, planId);
      try {
        await this.dropInterrupted(
          userId,
          workspaceId,
          await this.find(workspaceId, planId, pendingId),
        );
      } finally {
        await this.plans.releaseAddition(userId, planId, claim);
      }
    }
    const { count } =
      await this.prisma.crossPromotionPendingPlacement.updateMany({
        where: { id: pendingId, planId, workspaceId, ...OPEN_PENDING },
        data: { dismissedAt: new Date() },
      });
    if (!count) {
      const now = await this.find(workspaceId, planId, pendingId);
      if (!now.dismissedAt) throw closed();
    }
    return this.plan(workspaceId, planId);
  }

  private async takeBack(userId: string, id: string, posts: ScheduledPost[]) {
    if (!posts.length) return;
    const retained = await rollbackPlacements(
      this.telegramChannels,
      userId,
      posts,
    );
    await this.remember(id, retained).catch(() => undefined);
    if (retained.length)
      this.logger.error(
        `Posts of an unrecorded pending publication could not be removed: ${retained.map((post) => post.managedPostId).join(', ')}`,
      );
  }

  private async find(workspaceId: string, planId: string, id: string) {
    const row = await this.prisma.crossPromotionPendingPlacement.findFirst({
      where: { id, planId, workspaceId },
    });
    if (!row)
      throw notFound(
        'CROSS_PROMOTION_PENDING_NOT_FOUND',
        'This publication is not in the promotion',
      );
    return row;
  }

  private async plan(workspaceId: string, id: string) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    return this.readService.shape(workspaceId, row);
  }

  private async remember(
    id: string,
    posts: ScheduledPost[],
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    await tx.crossPromotionPendingPlacement.update({
      where: { id },
      data: { placementPostIds: posts },
    });
  }

  /**
   * Removes the unsent posts of an attempt that stopped halfway. True when a
   * post may be out already: it is kept, and nobody sends it again.
   */
  private async dropInterrupted(
    userId: string,
    workspaceId: string,
    pending: { id: string; placementPostIds: unknown },
  ) {
    const posts = links(pending.placementPostIds);
    if (!posts.length) return false;
    const existing = new Set(
      (
        await this.prisma.telegramManagedPost.findMany({
          where: {
            workspaceId,
            id: { in: posts.map((post) => post.managedPostId) },
          },
          select: { id: true },
        })
      ).map((post) => post.id),
    );
    const kept: ScheduledPost[] = [];
    for (const post of posts.filter((item) =>
      existing.has(item.managedPostId),
    )) {
      try {
        await this.telegramChannels.deleteManagedPost(
          userId,
          post.telegramChannelId,
          post.managedPostId,
          { onlyUnpublished: true },
        );
      } catch (error) {
        if (!(error instanceof NotFoundException)) kept.push(post);
      }
    }
    await this.remember(pending.id, kept);
    return kept.length > 0;
  }
}

const links = (value: unknown): ScheduledPost[] =>
  Array.isArray(value) ? (value as ScheduledPost[]) : [];
