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

/** A post closer than this to its time may already be leaving the queue. */
export const MANAGED_POST_MOVE_LEAD_MS = 60_000;
const CLAIM_MS = 120_000;
const MOVE_OWNER = 'move:';
export const MANAGED_POST_MOVE_UNCERTAIN =
  'A Telegram time move did not complete. The post keeps its Telegram schedule; its time is verified before the next change.';

type Post = TelegramManagedPost & {
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  };
};
type Remote = Awaited<ReturnType<TelegramManagedPostTimeMoveService['remote']>>;

/** No delivery, replacement or other move may own the post. */
const unclaimed = (workspaceId: string, id: string) =>
  ({
    id,
    workspaceId,
    status: 'SCHEDULED',
    sendOperations: { none: { status: { in: ['STARTED', 'UNKNOWN'] } } },
    OR: [
      { nativeRecovery: { is: null } },
      { nativeRecovery: { is: { status: { notIn: ['STARTED', 'UNKNOWN'] } } } },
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
    const lead = new Date(Date.now() + MANAGED_POST_MOVE_LEAD_MS);
    if (input.to <= lead)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_SCHEDULED',
        'Choose a time at least one minute ahead.',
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
        data: { scheduledAt: input.to },
      });
      if (moved.count !== 1) throw this.busy();
      return input.to;
    }
    if (post.sourceType !== 'MTPROTO' || !post.sourceId)
      throw this.busy('The scheduled post has no MTProto source.');
    // Resolved before the fence: a missing account changes nothing.
    const remote = await this.remote(post);
    const owner = `${MOVE_OWNER}${randomUUID()}`;
    const claimed = await this.prisma.telegramManagedPost.updateMany({
      where: { ...expected, telegramRemoteStatus: 'SCHEDULED' },
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date(Date.now() + CLAIM_MS),
        telegramRemoteStatus: 'UNKNOWN',
        lastError: MANAGED_POST_MOVE_UNCERTAIN,
      },
    });
    if (claimed.count !== 1) throw this.busy();
    return this.settle(post, remote, owner, input.to);
  }

  /**
   * Resolves a move whose outcome was not observed (lost response, process
   * stop): reads the queue and stores the time Telegram really has.
   */
  async verify(workspaceId: string, postId: string): Promise<Date | null> {
    const post = await this.load(workspaceId, postId);
    if (post.telegramRemoteStatus !== 'UNKNOWN') return post.scheduledAt;
    const remote = await this.remote(post);
    const owner = `${MOVE_OWNER}${randomUUID()}`;
    const claimed = await this.prisma.telegramManagedPost.updateMany({
      where: {
        ...unclaimed(workspaceId, postId),
        telegramRemoteStatus: 'UNKNOWN',
        lastError: MANAGED_POST_MOVE_UNCERTAIN,
        // Only an expired move claim, never another live owner.
        deliveryClaimOwner: { startsWith: MOVE_OWNER },
        deliveryClaimExpiresAt: { lte: new Date() },
      },
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date(Date.now() + CLAIM_MS),
      },
    });
    if (claimed.count !== 1) throw this.busy();
    return this.settle(post, remote, owner);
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

  private async settle(
    post: Post,
    { credentials, channel }: Remote,
    owner: string,
    to?: Date,
  ) {
    let failure: unknown = null;
    if (to)
      await this.mtproto
        .moveScheduledMessages({
          ...credentials,
          channel,
          messageIds: post.telegramScheduledMessageIds,
          scheduleAt: to,
          signal: AbortSignal.timeout(60_000),
        })
        .catch((error: unknown) => (failure = error));
    const observed = await this.mtproto
      .getScheduledHistory({ ...credentials, channel })
      .then((queue) => {
        const dates = post.telegramScheduledMessageIds.map(
          (id) => queue.find((message) => message.id === id)?.date ?? null,
        );
        const first = dates[0];
        return first && dates.every((date) => date === first)
          ? new Date(first)
          : null;
      })
      .catch(() => null);
    // Unobserved or split (part of an album moved): keep the fence. The
    // claim expires for verify(); Telegram still holds every message.
    if (!observed) throw this.busy(MANAGED_POST_MOVE_UNCERTAIN);
    const projected = await this.prisma.telegramManagedPost.updateMany({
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
    if (projected.count !== 1) throw this.busy(MANAGED_POST_MOVE_UNCERTAIN);
    if (to && observed.getTime() !== to.getTime())
      throw failure instanceof Error
        ? failure
        : this.busy('Telegram kept the previous time.');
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
