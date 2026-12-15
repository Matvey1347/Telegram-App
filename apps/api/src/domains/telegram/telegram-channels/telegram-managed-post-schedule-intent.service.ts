import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { TelegramManagedPost } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import {
  isDefiniteTelegramAnswer as definite,
  telegramFloodWaitMs,
} from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { managedPostScheduleIntentWhere } from '../../operations/scheduled-tasks/due-work-predicates';
import { deferAccountMovesSql } from './managed-post-schedule-deferral';

/** Closer than this to any time the post may go out, no edit is sent. */
export const MANAGED_POST_MOVE_CUTOFF_MS = 2 * 60_000;
/** A post that does not show its requested time is read again this soon. */
export const MANAGED_POST_MOVE_RECHECK_MS = 60_000;
/**
 * After a definite answer (4xx, FLOOD_WAIT, revoked session, unusable
 * account) it is read again this late, or after the flood wait if longer.
 */
export const MANAGED_POST_MOVE_REFUSED_RECHECK_MS = 15 * 60_000;
/** A publication of the same account within this window goes first. */
export const MANAGED_POST_MOVE_PUBLICATION_PRIORITY_MS = 5 * 60_000;
/** Due moves listed at a time by a reconcile_due wake, run one by one. */
export const MANAGED_POST_MOVES_PER_WAKE = 5;
/** No further move or batch of a wake starts after this. */
const MOVES_BUDGET_MS = 60_000;
/** One edit batch; the transport stops sending past it. */
const EDIT_BUDGET_MS = 20_000;
const PART_GONE = 'Part of the post left the scheduled queue.';

export type ManagedPostMoveOutcome = {
  /** MOVED: Telegram shows the requested time. PENDING: still converging. */
  state: 'MOVED' | 'PENDING';
  /** A time Telegram shows for every message; null when split or unread. */
  scheduledAt: Date | null;
  targetAt: Date;
  /** The recorded reason the move does not progress, if any. */
  error: string | null;
  /** An edit was sent to Telegram in this pass. */
  edited: boolean;
};

type Post = TelegramManagedPost & {
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  };
};
/** The scheduled queue read of a channel, shared by the moves of one wake. */
type QueueCache = Map<
  string,
  ReturnType<TelegramMtprotoClient['getScheduledHistory']>
>;

type Remote = {
  credentials: { apiId: string; apiHash: string; session: string };
  channel: ReturnType<TelegramChannelAccessService['mtprotoChannelReference']>;
};

/** Telegram keeps whole seconds; so is a time compared. */
const second = (instant: number) => Math.floor(instant / 1000);
/** Every message's time, or null when unread or one left the queue. */
const observed = (dates: (string | null)[] | null) =>
  dates?.every(Boolean) ? (dates as string[]).map(Date.parse) : null;

/**
 * The pause after a definite answer: a flood wait exactly (at least a
 * minute), so a short one does not leave an album split until the cutoff;
 * any other refusal, 15 minutes.
 */
const pauseAfter = (error: Error) => {
  const flood = telegramFloodWaitMs(error);
  return flood
    ? Math.max(MANAGED_POST_MOVE_RECHECK_MS, flood)
    : MANAGED_POST_MOVE_REFUSED_RECHECK_MS;
};

/** A last look this long before an instant still leaves room to correct it. */
const lookBefore = (instant: number) =>
  instant - MANAGED_POST_MOVE_CUTOFF_MS - MANAGED_POST_MOVE_RECHECK_MS;

/**
 * Converges a scheduled post to its requested time, level-triggered. The
 * intent (scheduleTargetAt) is stored; each pass reads Telegram's scheduled
 * queue and, while the messages do not show it, edits schedule_date of the
 * same message IDs, then reads again. No pass cancels or resends, so a late
 * or repeated edit is harmless: the next pass sees it and corrects it. Which
 * of the user's times the post goes out at is not guaranteed when Telegram
 * cannot be reached before the cutoff.
 */
@Injectable()
export class TelegramManagedPostScheduleIntentService {
  private readonly logger = new Logger(
    TelegramManagedPostScheduleIntentService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  /**
   * reconcile_due: the due intents, oldest first, one at a time, batch after
   * batch within the budget. A move is tried at most once per wake, so a
   * failing one neither stops the others nor is retried in a loop.
   */
  async convergeDue() {
    const started = performance.now();
    const within = () => performance.now() - started <= MOVES_BUDGET_MS;
    const tried: string[] = [];
    // One read of the scheduled queue per channel and wake; a pass that
    // edits replaces it with a fresh read of its own.
    const queues: QueueCache = new Map();
    let passes = 0;
    while (within()) {
      const due = await this.prisma.telegramManagedPost.findMany({
        where: {
          ...managedPostScheduleIntentWhere,
          scheduleCheckAt: { lte: new Date() },
          id: { notIn: tried },
        },
        orderBy: { scheduleCheckAt: 'asc' },
        select: { id: true, workspaceId: true },
        take: MANAGED_POST_MOVES_PER_WAKE,
      });
      if (!due.length) break;
      passes += await this.convergeBatch(due, tried, within, queues);
    }
    return passes;
  }

  private async convergeBatch(
    due: { id: string; workspaceId: string }[],
    tried: string[],
    within: () => boolean,
    queues: QueueCache,
  ) {
    let passes = 0;
    for (const post of due) {
      if (!within()) break;
      tried.push(post.id);
      const outcome = await this.converge(post.workspaceId, post.id, {
        dueBy: new Date(),
        queues,
      }).catch((error: unknown) => {
        this.logger.warn(
          `Schedule move of post ${post.id} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      });
      if (outcome) passes += 1;
    }
    return passes;
  }

  /**
   * A published post's move is over: what is left of its intent is cleared.
   * Every reconcile_due run calls it after identity reconciliation, which
   * marks native posts published, so this does not depend on a planned
   * read-back (after its last look a moved post has none). One statement;
   * it writes nothing when nothing is left. The new revision makes every
   * write of a pass or request read before it stale, so none restores an
   * intent on the published post. A failure is logged and left to the next
   * run: it never fails reconcile_due.
   */
  async clearPublished(postId?: string) {
    const cleared = await this.prisma.telegramManagedPost
      .updateMany({
        where: {
          ...(postId ? { id: postId } : {}),
          status: 'PUBLISHED',
          scheduleTargetAt: { not: null },
        },
        data: {
          scheduleTargetAt: null,
          scheduleCheckAt: null,
          scheduleIntentError: null,
          scheduleIntentTimes: [],
          scheduleIntentRevision: { increment: 1 },
        },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Clearing published move intents failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        return { count: 0 };
      });
    return cleared.count;
  }

  /**
   * Best effort and after the pass has committed: two passes of the account
   * meeting a flood wait at once never hold their own row while locking the
   * other's. A failure costs another move one read that meets the wait.
   */
  private async deferAccount(postId: string, sourceId: string, until: Date) {
    await this.prisma
      .$executeRaw(deferAccountMovesSql(postId, sourceId, until))
      .catch((error: unknown) =>
        this.logger.warn(
          `Deferring the moves of an account failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }

  /**
   * One pass of a pending intent; null when there is nothing to converge,
   * or (with dueBy) when it is no longer due, e.g. deferred by a flood wait
   * of its account meanwhile.
   */
  async converge(
    workspaceId: string,
    postId: string,
    options: { dueBy?: Date; queues?: QueueCache } = {},
  ): Promise<ManagedPostMoveOutcome | null> {
    const post = await this.load(workspaceId, postId);
    if (!post?.scheduleTargetAt) return null;
    if (
      options.dueBy &&
      !(post.scheduleCheckAt && post.scheduleCheckAt <= options.dueBy)
    )
      return null;
    if (post.status === 'PUBLISHED') {
      // The intent and its chain are over.
      await this.clearPublished(post.id);
      return null;
    }
    // Being sent or failed may return to SCHEDULED: looked at again later,
    // until the cutoff. A draft is not converged. No error is recorded.
    if (post.status !== 'SCHEDULED')
      return this.later(
        post,
        post.status === 'DRAFT' ? null : MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
      );
    // Claimed by a delivery, a replacement or a cancellation: again when the
    // claim expires. A publication of the same account soon: it goes first.
    // No MTProto source or an unusable account: recorded, no minute polling.
    if (post.deliveryClaimOwner)
      return this.later(
        post,
        Math.max(
          MANAGED_POST_MOVE_RECHECK_MS,
          (post.deliveryClaimExpiresAt?.getTime() ?? 0) - Date.now(),
        ),
      );
    if (post.sourceType !== 'MTPROTO' || !post.sourceId)
      return this.later(
        post,
        null,
        'The scheduled post has no MTProto source.',
      );
    if (await this.accountBusy(post))
      return this.later(post, MANAGED_POST_MOVE_RECHECK_MS);
    // Only a refusal of the account (4xx) is recorded; anything else, such
    // as a database error, is retried soon.
    const remote = await this.remote(post).catch((error: unknown) =>
      error instanceof HttpException && error.getStatus() < 500
        ? null
        : undefined,
    );
    if (remote === undefined)
      return this.later(post, MANAGED_POST_MOVE_RECHECK_MS);
    if (!remote)
      return this.later(
        post,
        MANAGED_POST_MOVE_REFUSED_RECHECK_MS,
        'The Telegram account of the post is not usable.',
      );
    return this.pass(post, remote, options.queues);
  }

  /** Nothing read or sent now: again after the delay, until the cutoff. */
  private async later(post: Post, delay: number | null, error?: string) {
    const at = delay === null ? null : Date.now() + delay;
    await this.prisma.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        scheduleIntentRevision: post.scheduleIntentRevision,
      },
      data: {
        scheduleCheckAt:
          at !== null && at < this.cutoff(post) ? new Date(at) : null,
        ...(error ? { scheduleIntentError: error } : {}),
      },
    });
    return {
      state: 'PENDING',
      scheduledAt: post.scheduledAt,
      targetAt: post.scheduleTargetAt!,
      error: error ?? post.scheduleIntentError,
      edited: false,
    } satisfies ManagedPostMoveOutcome;
  }

  /**
   * The same MTProto account sends a publication of its own soon: one being
   * sent under a live claim, a LOCAL post due within the window, or a LOCAL
   * retry due within it. Long-overdue or abandoned posts do not count, so a
   * move never yields to them forever. Native schedules are sent by Telegram.
   */
  private async accountBusy(post: Post) {
    const now = Date.now();
    const window = {
      gte: new Date(now - MANAGED_POST_MOVE_PUBLICATION_PRIORITY_MS),
      lte: new Date(now + MANAGED_POST_MOVE_PUBLICATION_PRIORITY_MS),
    };
    const sending = await this.prisma.telegramManagedPost.findFirst({
      where: {
        id: { not: post.id },
        sourceType: 'MTPROTO',
        sourceId: post.sourceId,
        OR: [
          {
            status: 'PUBLISHING',
            deliveryClaimExpiresAt: { gt: new Date(now) },
          },
          { status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt: window },
          {
            status: 'FAILED',
            scheduleMode: 'LOCAL',
            deliveryAttemptCount: { gt: 0 },
            deliveryNextAttemptAt: window,
          },
        ],
      },
      select: { id: true },
    });
    return Boolean(sending);
  }

  /** No edit is sent after this: the earlier of the shown and requested time. */
  private cutoff(post: Post, observed: number[] = []) {
    const shown = observed.length
      ? observed
      : [post.scheduledAt?.getTime() ?? Infinity];
    return (
      Math.min(post.scheduleTargetAt!.getTime(), ...shown) -
      MANAGED_POST_MOVE_CUTOFF_MS
    );
  }

  private async pass(post: Post, remote: Remote, queues?: QueueCache) {
    const target = post.scheduleTargetAt!;
    const shows = (values: (string | null)[] | null) =>
      observed(values)?.every((v) => second(v) === second(+target)) ?? false;
    let { dates, refused } = await this.read(post, remote, queues);
    const before = observed(dates);
    const edited =
      Boolean(before) &&
      !shows(dates) &&
      Date.now() < this.cutoff(post, before!);
    if (edited && before) {
      await this.mtproto
        .editScheduledMessagesDate({
          ...remote.credentials,
          channel: remote.channel,
          messageIds: post.telegramScheduledMessageIds,
          scheduleAt: target,
          instants: before.map((instant) => new Date(instant)),
          cutoffMs: MANAGED_POST_MOVE_CUTOFF_MS,
          timeoutMs: EDIT_BUDGET_MS,
        })
        .catch((error: unknown) => {
          if (definite(error)) refused = error as Error;
        });
      // Not read again on an account Telegram has just told to wait; what
      // applied before the wait is then unknown, not the time read before.
      const again =
        refused && telegramFloodWaitMs(refused)
          ? { dates: null, refused: null }
          : await this.read(post, remote, queues, true);
      dates = again.dates;
      refused = again.refused ?? refused;
    }
    const now = Date.now();
    const present = observed(dates);
    const uniform =
      present && new Set(present).size === 1 ? new Date(present[0]) : null;
    const moved = shows(dates);
    const retry =
      now + (refused ? pauseAfter(refused) : MANAGED_POST_MOVE_RECHECK_MS);
    // Kept until a pass sees the target or a new request is made. Part of an
    // album gone from the queue, the rest not: nothing more can converge.
    const error = moved
      ? null
      : (refused?.message ??
        (dates?.some(Boolean) && !present ? PART_GONE : undefined));
    // Shown: a last look before every future time of the chain (requested,
    // last observed, every earlier one) catches an edit that landed late.
    // Not shown or unread: again, until the cutoff. A message gone from the
    // queue: published or deleted, nothing more.
    const lastLooks = [target, post.scheduledAt, ...post.scheduleIntentTimes]
      .map((time) => lookBefore(time?.getTime() ?? -Infinity))
      .filter((instant) => instant > now);
    const next = moved
      ? lastLooks.length
        ? Math.min(...lastLooks)
        : null
      : dates && !present
        ? null
        : retry < this.cutoff(post, present ?? [])
          ? retry
          : null;
    await this.prisma.$transaction(async (tx) => {
      // A newer request owns the post from its own write on, even one back
      // to an earlier target: the revision never repeats.
      const saved = await tx.telegramManagedPost.updateMany({
        where: {
          id: post.id,
          status: 'SCHEDULED',
          deliveryClaimOwner: null,
          scheduleIntentRevision: post.scheduleIntentRevision,
        },
        data: {
          scheduleCheckAt: next === null ? null : new Date(next),
          ...(uniform ? { scheduledAt: uniform } : {}),
          ...(error === undefined ? {} : { scheduleIntentError: error }),
        },
      });
      // A kept replacement acknowledgement follows the observed time, so
      // recovery and the ordinary cancellation still match the post.
      if (saved.count === 1 && uniform)
        await tx.telegramManagedPostNativeRecovery.updateMany({
          where: { postId: post.id, status: 'ACKED' },
          data: { scheduledAt: uniform },
        });
    });
    // A flood wait holds the whole account, also when a newer request took
    // this post over: its other moves wait it out instead of each meeting it
    // with a read of its own.
    const flood = refused ? telegramFloodWaitMs(refused) : 0;
    if (flood && post.sourceId)
      await this.deferAccount(post.id, post.sourceId, new Date(now + flood));
    return {
      state: moved ? 'MOVED' : 'PENDING',
      scheduledAt: uniform,
      targetAt: target,
      error: error === undefined ? post.scheduleIntentError : error,
      edited,
    } satisfies ManagedPostMoveOutcome;
  }

  /**
   * Each stored message ID's scheduled date; null dates when unread, with
   * the error when Telegram's answer was definite.
   */
  private read(
    post: Post,
    { credentials, channel }: Remote,
    queues?: QueueCache,
    fresh = false,
  ): Promise<{ dates: (string | null)[] | null; refused: Error | null }> {
    const key = `${post.sourceId}:${post.telegramChannelId}`;
    const ids = post.telegramScheduledMessageIds;
    let history = queues?.get(key);
    if (fresh && queues) {
      // After an own edit: only this post's messages are looked up, not the
      // whole queue, and the shared read takes the result over so the next
      // move of the channel sees the edit.
      const found = this.mtproto.getScheduledMessagesByIds({
        ...credentials,
        channel,
        messageIds: ids,
      });
      const base = history ?? Promise.resolve([]);
      history = Promise.all([base, found]).then(([queue, looked]) => [
        ...queue.filter((message) => !ids.includes(message.id)),
        ...looked,
      ]);
      queues.set(key, history);
      const merged = history;
      history.catch(() => {
        if (queues.get(key) === merged) queues.delete(key);
      });
      return found.then(
        (looked) => ({
          dates: ids.map(
            (id) => looked.find((message) => message.id === id)?.date ?? null,
          ),
          refused: null,
        }),
        (error: unknown) => ({
          dates: null,
          refused: definite(error) ? (error as Error) : null,
        }),
      );
    }
    if (!history) {
      history = this.mtproto.getScheduledHistory({ ...credentials, channel });
      queues?.set(key, history);
      // A failed read is not kept: the next move of the channel tries again.
      const own = history;
      history.catch(() => {
        if (queues?.get(key) === own) queues.delete(key);
      });
    }
    return history.then(
      (queue) => ({
        dates: post.telegramScheduledMessageIds.map(
          (id) => queue.find((message) => message.id === id)?.date ?? null,
        ),
        refused: null,
      }),
      (error: unknown) => ({
        dates: null,
        refused: definite(error) ? (error as Error) : null,
      }),
    );
  }

  private async remote(post: Post): Promise<Remote> {
    const account = await this.access.connectedAccount(
      post.workspaceId,
      post.telegramChannelId,
      post.sourceId!,
    );
    return {
      credentials: this.access.accountCredentials(account),
      channel: this.access.mtprotoChannelReference(post.telegramChannel),
    };
  }

  private load(workspaceId: string, id: string): Promise<Post | null> {
    return this.prisma.telegramManagedPost.findFirst({
      where: { id, workspaceId },
      include: {
        telegramChannel: {
          select: {
            username: true,
            telegramChatId: true,
            inviteLink: true,
            telegramAccessHash: true,
          },
        },
      },
    });
  }
}
