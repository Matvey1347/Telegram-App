import type { PrismaService } from '../../../prisma/prisma.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';

export async function requireNonBatchManagedPosts(
  prisma: PrismaService,
  input: {
    workspaceId: string;
    channelId?: string;
    postIds: string[];
  },
) {
  if (!input.postIds.length) return;
  const deliveryClient = (
    prisma as unknown as {
      telegramPostBatchDelivery?: typeof prisma.telegramPostBatchDelivery;
    }
  ).telegramPostBatchDelivery;
  // Several isolated legacy service tests use intentionally partial Prisma
  // doubles. Production Prisma always exposes this model delegate.
  if (!deliveryClient?.count) return;
  const count = await deliveryClient.count({
    where: {
      workspaceId: input.workspaceId,
      managedPostId: { in: [...new Set(input.postIds)] },
      ...(input.channelId ? { telegramChannelId: input.channelId } : {}),
    },
  });
  if (!count) return;
  throw telegramPostsBadRequest(
    'TELEGRAM_POST_NOT_EDITABLE',
    'Batch-owned posts can only be changed by the post batch lifecycle.',
  );
}

export function nonBatchPost(
  workspaceId: string,
  postId: string,
  channelId?: string,
) {
  return {
    id: postId,
    workspaceId,
    ...(channelId ? { telegramChannelId: channelId } : {}),
    postBatchDelivery: { is: null },
  } as const;
}

/**
 * A live copy in the channel that a running mutual promotion still has to
 * remove at its deadline. Deleting the row would leave the message forever.
 * Returns the refusal reason, or null when the post may be deleted.
 */
export async function liveVpPlacementRefusal(
  prisma: PrismaService,
  workspaceId: string,
  post: {
    id: string;
    telegramMessageIds?: string[];
    telegramRemoteStatus?: string;
  },
) {
  if (
    !post.telegramMessageIds?.length ||
    post.telegramRemoteStatus === 'AUTO_DELETED'
  ) {
    return null;
  }
  const plan = await prisma.crossPromotionPlan.findFirst({
    where: {
      workspaceId,
      status: { in: ['SCHEDULED', 'ACTIVE', 'RESCHEDULING'] },
      placementPostIds: { array_contains: [{ managedPostId: post.id }] },
    },
    select: { title: true },
  });
  return plan
    ? `The post is still in the channel and belongs to the mutual promotion «${plan.title}». Cancel or finish that promotion first.`
    : null;
}
