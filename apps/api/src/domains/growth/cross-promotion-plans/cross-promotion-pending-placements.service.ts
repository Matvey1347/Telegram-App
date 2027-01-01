import {
  HttpStatus,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import {
  notFound,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { planUnavailable, underPlanLock } from './cross-promotion-plan-lock';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { unsettledSendCode } from '../../telegram/telegram-channels/telegram-managed-post-replacement-preflight';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import {
  checkPendingPublication,
  isOut,
  type KeptPost,
  OPEN_PENDING,
  pendingPublications,
  planWithPublication,
  scheduledAsAsked,
} from './cross-promotion-pending-placement';
import {
  assertFuturePublisherTimes,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { pendingClaimOwner } from './cross-promotion-addition-claim';
import { RESCHEDULING_TIMEOUT_MS } from './cross-promotion-plan-input';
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
const unconfirmed = () =>
  new StructuredHttpException(HttpStatus.CONFLICT, {
    code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED',
    message:
      'A post of this publication could not be taken back and may go out. Check the channel in Telegram.',
  });

/**
 * Adds the post of a publication that was left for later, or drops it. The
 * post goes the ordinary way of an added placement: under the plan's addition
 * claim, all channels or none. The publication carries the id of the pending
 * one and both are written together, so a repeated request adds nothing. A post
 * is remembered here in the write that creates it, and only while the row is
 * open; a row is dropped only while it remembers none. So neither can miss the
 * other, whatever claims the plan.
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
    if (pending.resolvedAt || pending.dismissedAt) {
      await this.releaseClosedClaim(userId, workspaceId, planId, pendingId);
      if (pending.resolvedAt) return this.plan(workspaceId, planId);
      throw closed();
    }
    checkPendingPublication(pending, dto);
    const mine = pending.side === 'MINE';
    if (mine) {
      await authorize();
      // A post left by an earlier attempt may be out: its time has passed.
      assertFuture(dto, links(pending.placementPostIds));
    }
    const claim = await this.plans.claimAddition(userId, planId, pendingId);
    const created: ScheduledPost[] = [];
    let kept: ScheduledPost[] = [];
    try {
      // Under the claim: a request that finished meanwhile has closed it.
      const current = await this.find(workspaceId, planId, pendingId);
      if (current.resolvedAt) {
        await this.plans.releaseAddition(userId, planId, claim);
        return await this.plan(workspaceId, planId);
      }
      if (current.dismissedAt) throw closed();
      const row = await this.prisma.crossPromotionPlan.findFirst({
        where: { id: planId, workspaceId, claimToken: claim.token },
      });
      if (!row) throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
      const left = await this.settle(userId, workspaceId, current, (post) =>
        scheduledAsAsked(post, row.title, dto),
      );
      if (left.stuck) throw left.stuck;
      const { publications, links: adopted } = pendingPublications(
        pendingId,
        row.title,
        dto,
        left.kept,
      );
      kept = adopted;
      created.push(...adopted);
      if (adopted.length) await this.remember(pendingId, adopted);
      if (mine) assertFuture(dto, adopted);
      const next = planWithPublication(row, pending, dto, publications);
      await this.plans.validateForScheduling(userId, next, {
        allowExistingPartnerOnly: !mine && row.deferredOwnOnly,
      });
      const publication = publications.find((item) => item.id === pendingId);
      const missing = publication?.placements.filter(
        (slot) =>
          !adopted.some(
            (post) => post.telegramChannelId === slot.telegramChannelId,
          ),
      );
      if (mine && publication && missing?.length) {
        await this.plans.preflightAddition(
          userId,
          planId,
          next,
          claim,
          publications.flatMap(({ id, placements }) =>
            placements.map((placement) => ({ publicationId: id, placement })),
          ),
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
          (posts, tx) =>
            this.remember(pendingId, posts, tx, posts.slice(0, -1)),
        );
      }
      return await this.plans.updateCompleted(userId, planId, next, {
        links: created,
        claim,
        pendingId,
      });
    } catch (error) {
      await this.takeBack(
        userId,
        planId,
        pendingId,
        claim.token,
        created,
        kept,
      );
      await this.plans
        .releaseAddition(userId, planId, claim)
        .catch(() => undefined);
      throw publicScheduleFailure(error);
    }
  }

  /** The publication is not needed any more: nothing goes out for it. */
  async dismiss(userId: string, planId: string, pendingId: string) {
    const workspaceId = await this.plans.workspaceIdOf(userId);
    const pending = await this.find(workspaceId, planId, pendingId);
    if (pending.dismissedAt || pending.resolvedAt) {
      await this.releaseClosedClaim(userId, workspaceId, planId, pendingId);
      if (pending.dismissedAt) return this.plan(workspaceId, planId);
      throw closed();
    }
    const snapshot = await this.prisma.crossPromotionPlan.findFirst({
      where: { id: planId, workspaceId },
      select: {
        status: true,
        claimType: true,
        claimToken: true,
        revision: true,
      },
    });
    if (!snapshot)
      throw new NotFoundException('Cross-promotion plan not found');
    const direct =
      !links(pending.placementPostIds).length &&
      (['DRAFT', 'CANCELLED'].includes(snapshot.status) ||
        (snapshot.status === 'RESCHEDULING' &&
          pendingClaimOwner(snapshot.claimToken) !== pendingId));
    const claim = direct
      ? null
      : await this.plans.claimAddition(userId, planId, pendingId, true);
    // Posts exist only while a request is adding them (then the claim refuses
    // this one) or after it stopped halfway: those must not go out any more.
    try {
      if (claim) {
        const left = await this.settle(
          userId,
          workspaceId,
          await this.find(workspaceId, planId, pendingId),
        );
        if (left.stuck) throw left.stuck;
        if (left.kept.length) throw unconfirmed();
      }
      const dismiss = (client: Prisma.TransactionClient) =>
        client.crossPromotionPendingPlacement.updateMany({
          where: {
            id: pendingId,
            planId,
            workspaceId,
            ...OPEN_PENDING,
            placementPostIds: { equals: [] },
            plan: {
              is: claim
                ? { status: 'RESCHEDULING', claimToken: claim.token }
                : {
                    status: snapshot.status,
                    claimType: snapshot.claimType,
                    claimToken: snapshot.claimToken,
                    revision: snapshot.revision,
                  },
            },
          },
          data: { dismissedAt: new Date() },
        });
      // Activation and direct dismissal serialize on the same plan row.
      const result = claim
        ? await dismiss(this.prisma)
        : await underPlanLock(this.prisma, workspaceId, planId, dismiss).catch(
            (error: unknown) => {
              if (error instanceof HttpException) throw error;
              throw planUnavailable(planId, error);
            },
          );
      if (!result)
        throw new NotFoundException('Cross-promotion plan not found');
      const { count } = result;
      if (!count) {
        const now = await this.find(workspaceId, planId, pendingId);
        if (now.resolvedAt) throw closed();
        if (!now.dismissedAt) {
          if (!claim && !links(now.placementPostIds).length)
            throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
          throw unconfirmed();
        }
      }
    } finally {
      if (claim) await this.plans.releaseAddition(userId, planId, claim);
    }
    return this.plan(workspaceId, planId);
  }

  private async releaseClosedClaim(
    userId: string,
    workspaceId: string,
    planId: string,
    pendingId: string,
  ) {
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id: planId, workspaceId },
      select: {
        status: true,
        claimType: true,
        claimToken: true,
        updatedAt: true,
      },
    });
    if (
      row?.status !== 'RESCHEDULING' ||
      row.claimType !== 'ADDITION' ||
      pendingClaimOwner(row.claimToken) !== pendingId ||
      row.updatedAt.getTime() >= Date.now() - RESCHEDULING_TIMEOUT_MS
    )
      return;
    const claim = await this.plans.claimAddition(
      userId,
      planId,
      pendingId,
      true,
    );
    await this.plans.releaseAddition(userId, planId, claim);
  }

  /**
   * Removes the posts of a failed addition while the plan is still ours. It is
   * not when the plan was written before the failure (a lost answer), or when
   * another request took over a slow one: then the posts are not ours either.
   * One removal fits into a renewed claim (RESCHEDULING_TIMEOUT_MS) many times
   * over; a post that is out has no such bound and is left. Whatever is left
   * stays remembered, and the next attempt adopts or replaces it.
   */
  private async takeBack(
    userId: string,
    planId: string,
    id: string,
    claimToken: string,
    created: ScheduledPost[],
    kept: ScheduledPost[],
  ) {
    const removed = new Set<ScheduledPost>();
    const own = created.filter((post) => !kept.includes(post)).reverse();
    for (const post of own) {
      const { count } = await this.prisma.crossPromotionPlan
        .updateMany({
          where: {
            id: planId,
            status: 'RESCHEDULING',
            claimType: 'ADDITION',
            claimToken,
          },
          data: { updatedAt: new Date() },
        })
        .catch(() => ({ count: 0 }));
      if (!count) return;
      try {
        await this.telegramChannels.deleteManagedPost(
          userId,
          post.telegramChannelId,
          post.managedPostId,
          { rollback: true, onlyUnpublished: true },
        );
        removed.add(post);
      } catch (error) {
        const reason = unsettledSendCode(error);
        this.logger.error(
          `Post ${post.managedPostId} of an unrecorded pending publication could not be removed${reason ? `: ${reason}` : ''}`,
        );
      }
    }
    if (!removed.size) return;
    const left = created.filter((post) => !removed.has(post));
    await this.remember(id, left, this.prisma, created, claimToken).catch(
      () => undefined,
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

  /** `before`: what the row must still remember, so a stopped request that wakes up writes nothing. */
  private async remember(
    id: string,
    posts: ScheduledPost[],
    tx: Prisma.TransactionClient = this.prisma,
    before?: ScheduledPost[],
    claimToken?: string,
  ) {
    const { count } = await tx.crossPromotionPendingPlacement.updateMany({
      where: {
        id,
        ...OPEN_PENDING,
        ...(before && { placementPostIds: { equals: before } }),
        ...(claimToken && { plan: { is: { claimToken } } }),
      },
      data: { placementPostIds: posts },
    });
    if (!count) throw closed();
  }

  /**
   * Sorts out the posts of an attempt that stopped halfway: an unsent one is
   * removed, one that is out (or `suits`) is kept as done. `stuck`: why an
   * unsent one stays: Telegram did not let it go, or never confirmed its send.
   */
  private async settle(
    userId: string,
    workspaceId: string,
    pending: { id: string; placementPostIds: unknown },
    suits: (post: TelegramManagedPost) => boolean = () => false,
  ) {
    const left = links(pending.placementPostIds);
    const kept: KeptPost[] = [];
    const stuck: ScheduledPost[] = [];
    let refusal: HttpException | undefined;
    if (!left.length) return { kept, stuck: refusal };
    const rows = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        id: { in: left.map((post) => post.managedPostId) },
      },
    });
    for (const link of left) {
      const post = rows.find((row) => row.id === link.managedPostId);
      if (!post) continue;
      const out = isOut(post);
      if (out || suits(post)) {
        kept.push({ link, post, out });
        continue;
      }
      try {
        await this.telegramChannels.deleteManagedPost(
          userId,
          link.telegramChannelId,
          link.managedPostId,
          { onlyUnpublished: true },
        );
      } catch (error) {
        if (error instanceof NotFoundException) continue;
        stuck.push(link);
        if (unsettledSendCode(error)) refusal = error as HttpException;
        else refusal ??= unconfirmed();
      }
    }
    // As the publisher continues the list from the kept ones.
    await this.remember(pending.id, [
      ...kept.map(({ link }) => link),
      ...stuck,
    ]);
    return { kept, stuck: refusal };
  }
}

const assertFuture = (
  dto: AddCrossPromotionPendingPublicationDto,
  except: ScheduledPost[],
) =>
  assertFuturePublisherTimes(
    dto.placements
      .filter(
        (slot) =>
          !except.some(
            (post) => post.telegramChannelId === slot.telegramChannelId,
          ),
      )
      .map((slot) => Date.parse(slot.scheduledAt)),
  );

const links = (value: unknown): ScheduledPost[] =>
  Array.isArray(value) ? (value as ScheduledPost[]) : [];
