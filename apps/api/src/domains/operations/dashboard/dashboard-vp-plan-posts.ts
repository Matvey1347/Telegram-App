import type { PrismaService } from '../../../prisma/prisma.service';

type Target = { telegramChannelId?: string };
type Placement = { managedPostId?: string; telegramChannelId?: string };

/**
 * Posts of direct mutual cross-promotion plans (CrossPromotionPlan) that
 * advertise one of `channelIds`: a placement counts for a target channel only
 * when it was published in another channel. Own-channel posts and posts that
 * advertise somebody else are not the test's VP. Only published posts count,
 * for as long as they stayed in Telegram (the end of a plan's tracking does not
 * remove its posts from the period). `advertised` names the target channels each
 * post counts for, so one read serves the total and every channel.
 */
export async function readCrossPromotionPosts(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
) {
  const plans = await prisma.crossPromotionPlan.findMany({
    where: {
      workspaceId,
      kind: 'DIRECT_MUTUAL',
      // A published post can outlive the plan's status: the lifecycle moves
      // a partly published plan between these before the next pass.
      status: { in: ['SCHEDULED', 'RESCHEDULING', 'ACTIVE', 'COMPLETED'] },
      scheduledAt: { lte: to },
    },
    select: { targets: true, placementPostIds: true },
  });
  const advertisedBy = new Map<string, Set<string>>();
  for (const plan of plans) {
    const targets = (
      Array.isArray(plan.targets) ? plan.targets : []
    ) as Target[];
    const placements = (
      Array.isArray(plan.placementPostIds) ? plan.placementPostIds : []
    ) as Placement[];
    const advertised = targets
      .map((target) => target.telegramChannelId)
      .filter((id): id is string => !!id && channelIds.includes(id));
    for (const placement of placements) {
      if (!placement.managedPostId) continue;
      for (const id of advertised) {
        if (id === placement.telegramChannelId) continue;
        const known = advertisedBy.get(placement.managedPostId) ?? new Set();
        advertisedBy.set(placement.managedPostId, known.add(id));
      }
    }
  }
  if (!advertisedBy.size) return [];
  const posts = await prisma.telegramManagedPost.findMany({
    where: {
      id: { in: [...advertisedBy.keys()] },
      workspaceId,
      publishedAt: { not: null, lte: to },
      // Alive in the period: not actually removed from Telegram before it
      // started. deleteAt is only the plan; a failed deletion is retried and the
      // post stays up until the remote status says AUTO_DELETED.
      OR: [
        { telegramRemoteStatus: { not: 'AUTO_DELETED' } },
        // Removed at an unknown time: it may have been up in the period, so it
        // stays and, without snapshots, is counted as a post with no data.
        { deleteAt: null },
        { deleteAt: { gte: from } },
      ],
    },
    select: {
      id: true,
      publishedAt: true,
      deleteAt: true,
      telegramRemoteStatus: true,
      telegramPost: { select: { id: true } },
    },
  });
  return posts.map((post) => ({
    ...post,
    advertised: advertisedBy.get(post.id) ?? new Set<string>(),
  }));
}
