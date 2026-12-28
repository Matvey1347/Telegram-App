import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { assertAbsentFromTelegram } from './telegram-managed-post-missing-draft';
import { exactNativeScheduleMatches } from './telegram-managed-post-rescheduler-repair';

/** An ordinary cancellation; operator, rejected and conversion claims have their own recovery. */
const ordinaryClaim =
  /^native-cancel:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
/** The deletion call ends within a minute, so an older claim has nobody behind it. */
const abandonedAfterMs = 3 * 60_000;
/**
 * Read this close to its time or later, an absent message may be going out: it has left the queue
 * and is not in the history yet. The same margin as in the replacement recovery.
 */
const queueMarginMs = 15_000;

export type NativeCancellationOutcome =
  /** The local post is gone. */
  | 'DELETED'
  /** Telegram no longer holds the message; only the local post is left. */
  | 'REMOVED'
  /** The post was not touched, or Telegram still holds it: it will go out. */
  | 'STANDS'
  | 'UNKNOWN';

/**
 * Finds out what a cancellation that ended in an error did, and lifts its fence only on evidence
 * read through the original sender: the exact messages are still queued, or neither the queue nor
 * the complete channel history has them, and the queue was read well before their time.
 */
export async function settleNativeCancellation(
  deps: {
    prisma: PrismaService;
    mtprotoClient: TelegramMtprotoClient;
    access: TelegramChannelAccessService;
  },
  workspaceId: string,
  postId: string,
  ownClaim?: string,
): Promise<NativeCancellationOutcome> {
  const { prisma, mtprotoClient, access } = deps;
  const post = await prisma.telegramManagedPost.findFirst({
    where: { id: postId, workspaceId },
    include: { telegramChannel: true },
  });
  if (!post) return 'DELETED';
  const claim = post.deliveryClaimOwner;
  if (claim?.startsWith('native-cancel-acked:')) return 'REMOVED';
  if (!claim?.startsWith('native-cancel:')) return 'STANDS';
  if (
    !ordinaryClaim.test(claim) ||
    post.botApiConversionIntent !== null ||
    !post.sourceId ||
    (claim !== ownClaim &&
      Date.now() - post.updatedAt.getTime() < abandonedAfterMs)
  )
    return 'UNKNOWN';
  const settle = async (deliveryClaimOwner: string | null) => {
    const { count } = await prisma.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        workspaceId,
        deliveryClaimOwner: claim,
        updatedAt: post.updatedAt,
      },
      data: {
        deliveryClaimOwner,
        ...(deliveryClaimOwner ? {} : { deliveryClaimExpiresAt: null }),
      },
    });
    return count === 1;
  };
  try {
    const account = await access.connectedAccount(
      workspaceId,
      post.telegramChannelId,
      post.sourceId,
    );
    const queue = await mtprotoClient.getScheduledHistory({
      ...access.accountCredentials(account),
      channel: access.mtprotoChannelReference(post.telegramChannel),
      requireDeletionAccess: true,
    });
    if (exactNativeScheduleMatches(post, queue))
      return (await settle(null)) ? 'STANDS' : 'UNKNOWN';
    if (
      !post.scheduledAt ||
      Date.now() > post.scheduledAt.getTime() - queueMarginMs
    )
      return 'UNKNOWN';
    await assertAbsentFromTelegram(post, access, mtprotoClient);
  } catch {
    return 'UNKNOWN';
  }
  return (await settle(claim.replace('native-cancel:', 'native-cancel-acked:')))
    ? 'REMOVED'
    : 'UNKNOWN';
}
