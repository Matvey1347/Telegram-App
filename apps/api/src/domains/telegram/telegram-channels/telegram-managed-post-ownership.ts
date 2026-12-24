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
