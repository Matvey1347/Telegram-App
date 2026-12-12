import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import {
  MANAGED_POST_MOVE_RECHECK_MS,
  type ManagedPostMoveOutcome,
  TelegramManagedPostScheduleIntentService,
} from './telegram-managed-post-schedule-intent.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';

/** Both the current and the new time must be further ahead than this. */
export const MANAGED_POST_MOVE_MARGIN_MS = 10 * 60_000;
/** Future times of one post: the shown one and every requested one. */
export const MANAGED_POST_MOVE_TIMES_LIMIT = 8;

/** No delivery, replacement or uncertain send may own the post. */
const movable = (workspaceId: string, id: string) =>
  ({
    id,
    workspaceId,
    status: 'SCHEDULED',
    deliveryClaimOwner: null,
    sendOperations: { none: { status: { in: ['STARTED', 'UNKNOWN'] } } },
    OR: [
      { nativeRecovery: { is: null } },
      {
        nativeRecovery: {
          is: { status: { notIn: ['PREPARED', 'STARTED', 'UNKNOWN'] } },
        },
      },
    ],
  }) satisfies Prisma.TelegramManagedPostWhereInput;

const busy = () =>
  new ConflictException(
    'The post is being sent or changed; nothing was moved.',
  );

/**
 * Accepts a move of a scheduled post: stores the intent and makes one pass
 * right away. MOVED: Telegram shows the new time. PENDING: reconcile_due
 * keeps converging. A refusal that moved nothing withdraws the request.
 */
@Injectable()
export class TelegramManagedPostMoveRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly intents: TelegramManagedPostScheduleIntentService,
  ) {}

  async request(input: {
    workspaceId: string;
    postId: string;
    from: Date;
    to: Date;
  }): Promise<ManagedPostMoveOutcome> {
    // Telegram keeps whole seconds.
    const to = new Date(Math.floor(input.to.getTime() / 1000) * 1000);
    const now = Date.now();
    const ahead = now + MANAGED_POST_MOVE_MARGIN_MS;
    if (to.getTime() <= ahead || input.from.getTime() <= ahead)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_SCHEDULED',
        'Both the current and the new time must be more than ten minutes ahead.',
      );
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: { id: input.postId, workspaceId: input.workspaceId },
    });
    if (!post) throw new NotFoundException('Managed post not found');
    const base = movable(input.workspaceId, input.postId);
    if (!post.telegramScheduledMessageIds.length) {
      // Sent by the application at scheduledAt: moving it is the record.
      if (post.scheduleMode === 'TELEGRAM_NATIVE') throw busy();
      const moved = await this.prisma.telegramManagedPost.updateMany({
        where: { ...base, scheduledAt: input.from },
        data: { scheduledAt: to },
      });
      if (moved.count !== 1) throw busy();
      return {
        state: 'MOVED',
        scheduledAt: to,
        targetAt: to,
        error: null,
        edited: false,
      };
    }
    // Every future time the post may go out at; past ones no longer matter.
    const times = [
      ...new Set(
        [...post.scheduleIntentTimes, post.scheduledAt, input.from, to]
          .map((time) => time?.getTime() ?? 0)
          .filter((time) => time > now),
      ),
    ]
      .sort((a, b) => a - b)
      .map((time) => new Date(time));
    if (times.length > MANAGED_POST_MOVE_TIMES_LIMIT)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_SCHEDULED',
        'This publication was moved too many times; wait for the moves to settle.',
      );
    const revision = post.scheduleIntentRevision + 1;
    const written = await this.prisma.telegramManagedPost.updateMany({
      where: {
        ...base,
        telegramRemoteStatus: 'SCHEDULED',
        scheduledAt: { gt: new Date(ahead) },
        // Nothing changed since the post was read: one request wins.
        scheduleIntentRevision: post.scheduleIntentRevision,
        // The caller's time is the pending target, or the observed time.
        AND: [
          {
            OR: [
              { scheduleTargetAt: input.from },
              { scheduleTargetAt: null, scheduledAt: input.from },
            ],
          },
        ],
      },
      data: {
        scheduleTargetAt: to,
        scheduleCheckAt: new Date(now),
        scheduleIntentRevision: revision,
        scheduleIntentError: null,
        scheduleIntentTimes: times,
      },
    });
    if (written.count !== 1) throw busy();
    notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
    const outcome = (await this.intents.converge(
      input.workspaceId,
      input.postId,
    )) ?? {
      state: 'PENDING',
      scheduledAt: null,
      targetAt: to,
      error: null,
      edited: false,
    };
    const mine = { id: post.id, scheduleIntentRevision: revision };
    if (
      outcome.state !== 'MOVED' &&
      outcome.error &&
      (!outcome.edited ||
        outcome.scheduledAt?.getTime() === post.scheduledAt?.getTime())
    ) {
      // Refused and nothing moved: the previous state stands, and the next
      // revision makes any pass of this request stale.
      await this.prisma.telegramManagedPost.updateMany({
        where: mine,
        data: {
          scheduleTargetAt: post.scheduleTargetAt,
          scheduleCheckAt: post.scheduleCheckAt,
          scheduleIntentRevision: revision + 1,
          scheduleIntentError: post.scheduleIntentError,
          scheduleIntentTimes: post.scheduleIntentTimes,
        },
      });
      throw new ConflictException(
        `Telegram did not move the post: ${outcome.error}`,
      );
    }
    // One more look soon: a late edit lands early if at all. Not after a
    // recorded error, whose pause stands.
    if (outcome.error) return outcome;
    const soon = new Date(Date.now() + MANAGED_POST_MOVE_RECHECK_MS);
    await this.prisma.telegramManagedPost.updateMany({
      where: { ...mine, scheduleCheckAt: { gt: soon } },
      data: { scheduleCheckAt: soon },
    });
    return outcome;
  }
}
