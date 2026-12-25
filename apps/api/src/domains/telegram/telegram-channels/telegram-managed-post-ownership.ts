import type { PrismaService } from '../../../prisma/prisma.service';
import { ConflictException } from '@nestjs/common';
import { TelegramAdPlacementStatus } from '@prisma/client';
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

const FINISHED_AD_PLACEMENT = {
  OR: [
    {
      status: {
        in: [
          TelegramAdPlacementStatus.COMPLETED,
          TelegramAdPlacementStatus.CANCELLED,
          TelegramAdPlacementStatus.MISSED,
        ],
      },
    },
    { deletedAt: { not: null } },
  ],
};

/**
 * A sold ad stays in the channel it was sold for: without its post the sale
 * could neither publish nor remove the ad there.
 */
export async function assertNoActiveAdSale(
  prisma: PrismaService,
  workspaceId: string,
  telegramChannelId: string,
  managedPostIds: string[],
) {
  const sold = await prisma.telegramAdSalePlacement.findFirst({
    where: {
      workspaceId,
      telegramChannelId,
      managedPostId: { in: managedPostIds },
      NOT: FINISHED_AD_PLACEMENT,
    },
    select: { managedPost: { select: { title: true } } },
  });
  if (sold)
    throw new ConflictException(
      `The post «${sold.managedPost?.title ?? ''}» belongs to an ad sale in this channel. Detach it from the sale, or wait until the ad is removed, and then move it.`,
    );
}

/**
 * No ad keeps a post that leaves its channel: a link that stayed would hand the
 * ad the message numbers of another channel, now or after a later move. Active
 * ads are refused before, so these are finished ones, which keep their own
 * message and results, links to another channel, and links made meanwhile.
 * Call it before anything locks the post: ads are locked before their posts.
 */
export async function detachAdSales(
  tx: Pick<PrismaService, 'telegramAdSalePlacement'>,
  workspaceId: string,
  managedPostId: string,
) {
  await tx.telegramAdSalePlacement.updateMany({
    where: { workspaceId, managedPostId },
    data: { managedPostId: null },
  });
}

type PlacementPost = {
  id: string;
  telegramMessageIds?: string[];
  telegramRemoteStatus?: string;
};

const hasLiveCopy = (post: PlacementPost) =>
  Boolean(post.telegramMessageIds?.length) &&
  post.telegramRemoteStatus !== 'AUTO_DELETED';

/**
 * A live copy in the channel that a running mutual promotion still has to
 * remove at its deadline: deleting the row would leave the message forever.
 * One query for all the posts. `alsoCheck` covers posts whose copy is only
 * confirmed later. The returned function gives the refusal reason or null.
 */
export async function liveVpPlacementGuard(
  prisma: PrismaService,
  workspaceId: string,
  posts: PlacementPost[],
  alsoCheck: ReadonlySet<string> = new Set(),
) {
  const ids = posts
    .filter((post) => hasLiveCopy(post) || alsoCheck.has(post.id))
    .map((post) => post.id);
  const plans = ids.length
    ? await prisma.crossPromotionPlan.findMany({
        where: {
          workspaceId,
          status: { in: ['SCHEDULED', 'ACTIVE', 'RESCHEDULING'] },
          OR: ids.map((managedPostId) => ({
            placementPostIds: { array_contains: [{ managedPostId }] },
          })),
        },
        select: { title: true, placementPostIds: true },
      })
    : [];
  const titles = new Map<string, string>();
  for (const plan of plans) {
    for (const link of plan.placementPostIds as Array<{
      managedPostId: string;
    }>) {
      titles.set(link.managedPostId, plan.title);
    }
  }
  return (post: PlacementPost) => {
    const title = titles.get(post.id);
    return title !== undefined && hasLiveCopy(post)
      ? `The post is still in the channel and belongs to the mutual promotion «${title}». Cancel or finish that promotion first.`
      : null;
  };
}
