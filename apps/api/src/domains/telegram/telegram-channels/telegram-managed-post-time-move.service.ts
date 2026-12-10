import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import {
  MTPROTO_LATE_APPLY_MS,
  TelegramScheduledMoveRefused,
} from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import { MANAGED_POST_MOVE_CLAIM_PREFIX } from '../../operations/scheduled-tasks/due-work-predicates';

const EDIT_DEADLINE_MS = 60_000;
const MARGIN_MS = 60_000;
/**
 * A claim outlives every edit sent under it: edits stop at the edit deadline
 * and take effect within MTPROTO_LATE_APPLY_MS or never. No one else touches
 * the post before then, so a read after expiry is final.
 */
const CLAIM_MS = EDIT_DEADLINE_MS + MTPROTO_LATE_APPLY_MS + MARGIN_MS;
/** Both instants stay ahead of every edit and its latest possible effect. */
export const MANAGED_POST_MOVE_LEAD_MS = CLAIM_MS;
/** An unresolved verify() waits at least a full claim before the next try. */
const RETRY_MS = CLAIM_MS + 2 * 60_000;
export const MANAGED_POST_MOVE_UNCERTAIN =
  'A Telegram time move did not complete. The post keeps its Telegram schedule; its time is verified before the next change.';
export const MANAGED_POST_MOVE_UNRESOLVED =
  'A Telegram time move left the post split or partly gone from the queue. Check the channel, then delete or recreate the post.';

/** The claim carries the target, so a later verify() can finish the move. */
const moveOwner = (to: Date | null) =>
  `${MANAGED_POST_MOVE_CLAIM_PREFIX}${randomUUID()}@${to?.getTime() ?? 0}`;
const ownerTarget = (owner: string | null) => {
  const target = Number(owner?.split('@')[1]);
  return target > 0 ? new Date(target) : null;
};

type Post = TelegramManagedPost & {
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  };
};
type Remote = Awaited<ReturnType<TelegramManagedPostTimeMoveService['remote']>>;
type Dates = (string | null)[] | null;

/** No delivery, replacement or other move may own the post. */
const unclaimed = (workspaceId: string, id: string) =>
  ({
    id,
    workspaceId,
    status: 'SCHEDULED',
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

/**
 * Moves one scheduled managed post to another instant. A Telegram-native
 * schedule is moved in place (same message IDs), so no step leaves the post
 * unscheduled or duplicated. The stored time is always the time observed in
 * Telegram's queue; an unobserved outcome keeps the UNKNOWN fence until a
 * later read proves the time.
 */
@Injectable()
export class TelegramManagedPostTimeMoveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  /** Returns the time the post is scheduled at after the move. */
  async move(input: {
    workspaceId: string;
    postId: string;
    from: Date;
    to: Date;
  }): Promise<Date> {
    // Telegram schedules whole seconds.
    const to = new Date(Math.floor(input.to.getTime() / 1000) * 1000);
    const lead = new Date(Date.now() + MANAGED_POST_MOVE_LEAD_MS);
    if (to <= lead)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_SCHEDULED',
        'Choose a time at least eight minutes ahead.',
      );
    const post = await this.load(input.workspaceId, input.postId);
    // The caller's time must still be the stored one, far enough ahead.
    const expected = {
      ...unclaimed(input.workspaceId, input.postId),
      scheduledAt: { equals: input.from, gt: lead },
      deliveryClaimOwner: null,
    } satisfies Prisma.TelegramManagedPostWhereInput;
    if (!post.telegramScheduledMessageIds.length) {
      if (post.scheduleMode === 'TELEGRAM_NATIVE')
        throw this.busy('The native schedule has no verified Telegram IDs.');
      const moved = await this.prisma.telegramManagedPost.updateMany({
        where: expected,
        data: { scheduledAt: to },
      });
      if (moved.count !== 1) throw this.busy();
      return to;
    }
    if (post.sourceType !== 'MTPROTO' || !post.sourceId)
      throw this.busy('The scheduled post has no MTProto source.');
    // Resolved before the fence: a missing account changes nothing.
    const remote = await this.remote(post);
    const owner = moveOwner(to);
    const lease = new Date(Date.now() + CLAIM_MS);
    const claimed = await this.prisma.telegramManagedPost.updateMany({
      where: { ...expected, telegramRemoteStatus: 'SCHEDULED' },
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: lease,
        telegramRemoteStatus: 'UNKNOWN',
        lastError: MANAGED_POST_MOVE_UNCERTAIN,
      },
    });
    if (claimed.count !== 1) throw this.busy();
    const failure = await this.edit(post, remote, input.from, to, lease);
    const observed = await this.settle(post, remote, owner, to, failure);
    if (observed.getTime() !== to.getTime())
      throw failure instanceof Error
        ? failure
        : this.busy('Telegram kept the previous time.');
    return observed;
  }

  /**
   * Resolves a move whose outcome was not observed (lost response, process
   * stop) after its claim expired. A split album is moved again as a whole:
   * only schedule_date changes, so repeating it never sends anything.
   */
  async verify(workspaceId: string, postId: string): Promise<Date> {
    const post = await this.load(workspaceId, postId);
    if (post.telegramRemoteStatus !== 'UNKNOWN' || !post.scheduledAt)
      throw this.busy('The post has no unverified time move.');
    const remote = await this.remote(post);
    const owner = moveOwner(ownerTarget(post.deliveryClaimOwner));
    const lease = new Date(Date.now() + CLAIM_MS);
    const claimed = await this.prisma.telegramManagedPost.updateMany({
      where: {
        ...unclaimed(workspaceId, postId),
        telegramRemoteStatus: 'UNKNOWN',
        // Only an expired move claim, never another live or foreign owner.
        deliveryClaimOwner: {
          startsWith: MANAGED_POST_MOVE_CLAIM_PREFIX,
          equals: post.deliveryClaimOwner,
        },
        deliveryClaimExpiresAt: { lte: new Date() },
      },
      data: { deliveryClaimOwner: owner, deliveryClaimExpiresAt: lease },
    });
    if (claimed.count !== 1) throw this.busy();
    return this.settle(post, remote, owner, ownerTarget(owner), null, lease);
  }

  private async remote(post: Post) {
    if (!post.sourceId) throw this.busy('The post has no Telegram source.');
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

  /**
   * Resolves to the failure, or null; never throws. The edit deadline is
   * bound to the claim: it ends early enough that any edit still in flight
   * takes effect before the claim can expire.
   */
  private edit(
    post: Post,
    { credentials, channel }: Remote,
    from: Date,
    to: Date,
    lease: Date,
  ) {
    const timeoutMs = Math.min(
      EDIT_DEADLINE_MS,
      lease.getTime() - MTPROTO_LATE_APPLY_MS - MARGIN_MS - Date.now(),
    );
    if (timeoutMs <= 0)
      return Promise.resolve(
        new TelegramScheduledMoveRefused(
          'The claim is too old; nothing was sent.',
        ),
      );
    return this.mtproto
      .moveScheduledMessages({
        ...credentials,
        channel,
        messageIds: post.telegramScheduledMessageIds,
        scheduleAt: to,
        scheduledFrom: from,
        timeoutMs,
      })
      .then(
        () => null,
        (error: unknown) => error ?? new Error('Telegram move failed'),
      );
  }

  /** Each stored message ID's scheduled date, or null when unread. */
  private read(post: Post, { credentials, channel }: Remote): Promise<Dates> {
    return this.mtproto
      .getScheduledHistory({ ...credentials, channel })
      .then((queue) =>
        post.telegramScheduledMessageIds.map(
          (id) => queue.find((message) => message.id === id)?.date ?? null,
        ),
      )
      .catch(() => null);
  }

  private async settle(
    post: Post,
    remote: Remote,
    owner: string,
    to: Date | null,
    failure: unknown,
    /** Set by verify(): its claim, under which a split album is repaired. */
    lease: Date | null = null,
  ): Promise<Date> {
    const recovering = lease !== null;
    let dates = await this.read(post, remote);
    const present = dates?.every(Boolean) ? (dates as string[]) : [];
    const earliest = new Date(Math.min(...present.map(Date.parse)));
    const lead = Date.now() + MANAGED_POST_MOVE_LEAD_MS;
    if (
      lease &&
      new Set(present).size > 1 &&
      to &&
      Math.min(to.getTime(), +earliest) > lead
    ) {
      failure = await this.edit(post, remote, earliest, to, lease);
      dates = await this.read(post, remote);
    }
    const first = dates?.[0];
    const observed =
      first && dates!.every((date) => date === first) ? new Date(first) : null;
    // A lost request may still land, unless the target is already in place.
    const pending =
      failure !== null &&
      !(failure instanceof TelegramScheduledMoveRefused) &&
      observed?.getTime() !== to?.getTime();
    if (!observed || pending) {
      // move() keeps the fence for verify(). verify() releases a post that is
      // read but split beyond repair or partly gone, so it can be deleted;
      // an unread queue or a pending request is retried later.
      const unresolved = recovering && dates !== null && !pending;
      if (recovering)
        await this.prisma.telegramManagedPost.updateMany({
          where: { id: post.id, deliveryClaimOwner: owner },
          data: unresolved
            ? {
                deliveryClaimOwner: null,
                deliveryClaimExpiresAt: null,
                lastError: MANAGED_POST_MOVE_UNRESOLVED,
              }
            : {
                deliveryClaimExpiresAt: new Date(Date.now() + RETRY_MS),
              },
        });
      throw this.busy(
        unresolved ? MANAGED_POST_MOVE_UNRESOLVED : MANAGED_POST_MOVE_UNCERTAIN,
      );
    }
    const projected = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.telegramManagedPost.updateMany({
        where: {
          id: post.id,
          workspaceId: post.workspaceId,
          status: 'SCHEDULED',
          deliveryClaimOwner: owner,
        },
        data: {
          scheduledAt: observed,
          telegramRemoteStatus: 'SCHEDULED',
          lastError: null,
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
        },
      });
      // A kept replacement acknowledgement follows the new time, so its
      // recovery and the ordinary cancellation still match the post.
      if (moved.count === 1)
        await tx.telegramManagedPostNativeRecovery.updateMany({
          where: { postId: post.id, status: 'ACKED' },
          data: { scheduledAt: observed },
        });
      return moved.count;
    });
    if (projected !== 1) throw this.busy(MANAGED_POST_MOVE_UNCERTAIN);
    return observed;
  }

  private async load(workspaceId: string, id: string): Promise<Post> {
    const post = await this.prisma.telegramManagedPost.findFirst({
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
    if (!post) throw new NotFoundException('Managed post not found');
    return post;
  }

  private busy(
    reason = 'The post is being sent or changed; nothing was moved.',
  ) {
    return new ConflictException(reason);
  }
}
