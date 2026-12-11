import { Injectable } from '@nestjs/common';
import type { TelegramManagedPost } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramScheduledMoveRefused } from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import { TelegramChannelAccessService } from './telegram-channel-access.service';

/** Closer than this to any time the post may go out, no edit is sent. */
export const MANAGED_POST_MOVE_CUTOFF_MS = 2 * 60_000;
/** A post that does not show its requested time is read again this soon. */
export const MANAGED_POST_MOVE_RECHECK_MS = 60_000;
/** After a definite refusal (rights revoked, 4xx) it is read again this late. */
export const MANAGED_POST_MOVE_REFUSED_RECHECK_MS = 15 * 60_000;
/** One edit batch; the transport stops sending past it. */
const EDIT_BUDGET_MS = 20_000;

export type ManagedPostMoveOutcome = {
  /** MOVED: Telegram shows the requested time. PENDING: still converging. */
  state: 'MOVED' | 'PENDING';
  /** A time Telegram shows for every message; null when split or unread. */
  scheduledAt: Date | null;
  targetAt: Date;
};

type Post = TelegramManagedPost & {
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  };
};
type Remote = {
  credentials: { apiId: string; apiHash: string; session: string };
  channel: ReturnType<TelegramChannelAccessService['mtprotoChannelReference']>;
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  /** One pass of a pending intent; null when there is nothing to converge. */
  async converge(
    workspaceId: string,
    postId: string,
  ): Promise<ManagedPostMoveOutcome | null> {
    const post = await this.load(workspaceId, postId);
    if (!post?.scheduleTargetAt) return null;
    const mine = {
      id: post.id,
      scheduleIntentRevision: post.scheduleIntentRevision,
    };
    if (post.status !== 'SCHEDULED') {
      // Published: the intent and its chain are over. Otherwise nothing is
      // converged until the post is scheduled again; no error is recorded.
      await this.prisma.telegramManagedPost.updateMany({
        where: mine,
        data:
          post.status === 'PUBLISHED'
            ? {
                scheduleTargetAt: null,
                scheduleCheckAt: null,
                scheduleIntentError: null,
                scheduleIntentTimes: [],
              }
            : { scheduleCheckAt: null },
      });
      return null;
    }
    // Claimed by a delivery, a replacement or a cancellation, or the account
    // is unusable: nothing is read or sent now; again later, until the cutoff.
    const remote = post.deliveryClaimOwner
      ? null
      : await this.remote(post).catch(() => null);
    if (!remote) {
      const later = Date.now() + MANAGED_POST_MOVE_RECHECK_MS;
      await this.prisma.telegramManagedPost.updateMany({
        where: mine,
        data: {
          scheduleCheckAt: later < this.cutoff(post) ? new Date(later) : null,
        },
      });
      return {
        state: 'PENDING',
        scheduledAt: post.scheduledAt,
        targetAt: post.scheduleTargetAt,
      };
    }
    return this.pass(post, remote);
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

  private async pass(post: Post, remote: Remote) {
    const target = post.scheduleTargetAt!;
    const shows = (values: (string | null)[] | null) =>
      Boolean(
        values?.every(
          (value) => value && Date.parse(value) === target.getTime(),
        ),
      );
    let dates = await this.read(post, remote);
    let refused: TelegramScheduledMoveRefused | null = null;
    const before = dates?.every(Boolean)
      ? (dates as string[]).map(Date.parse)
      : null;
    if (before && !shows(dates) && Date.now() < this.cutoff(post, before)) {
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
          if (error instanceof TelegramScheduledMoveRefused) refused = error;
        });
      dates = await this.read(post, remote);
    }
    const now = Date.now();
    const present = dates?.every(Boolean)
      ? (dates as string[]).map(Date.parse)
      : null;
    const uniform =
      present && new Set(present).size === 1 ? new Date(present[0]) : null;
    const moved = shows(dates);
    const retry =
      now +
      (refused
        ? MANAGED_POST_MOVE_REFUSED_RECHECK_MS
        : MANAGED_POST_MOVE_RECHECK_MS);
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
          // Kept until a pass sees the target or a new request is made.
          ...(refused
            ? { scheduleIntentError: refused.message }
            : moved
              ? { scheduleIntentError: null }
              : {}),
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
    return {
      state: moved ? 'MOVED' : 'PENDING',
      scheduledAt: uniform,
      targetAt: target,
    } satisfies ManagedPostMoveOutcome;
  }

  /** Each stored message ID's scheduled date, or null when unread. */
  private read(post: Post, { credentials, channel }: Remote) {
    return this.mtproto
      .getScheduledHistory({ ...credentials, channel })
      .then((queue) =>
        post.telegramScheduledMessageIds.map(
          (id) => queue.find((message) => message.id === id)?.date ?? null,
        ),
      )
      .catch(() => null);
  }

  private async remote(post: Post): Promise<Remote> {
    if (post.sourceType !== 'MTPROTO' || !post.sourceId)
      throw new Error('The scheduled post has no MTProto source.');
    const account = await this.access.connectedAccount(
      post.workspaceId,
      post.telegramChannelId,
      post.sourceId,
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
