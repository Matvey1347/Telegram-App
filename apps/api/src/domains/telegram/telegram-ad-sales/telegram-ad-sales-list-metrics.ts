import type { PrismaService } from '../../../prisma/prisma.service';

type SaleListRow = {
  placements: {
    telegramChannelId: string;
    managedPost: { telegramMessageIds: string[] } | null;
  }[];
};
export type ManagedPostMetric = Awaited<ReturnType<typeof load>>[number];

export async function managedPostMetrics(
  prisma: PrismaService,
  workspaceId: string,
  sales: SaleListRow[],
) {
  const keys = new Map<
    string,
    { telegramChannelId: string; telegramMessageId: string }
  >();
  for (const sale of sales) {
    for (const placement of sale.placements) {
      for (const telegramMessageId of placement.managedPost
        ?.telegramMessageIds ?? []) {
        keys.set(`${placement.telegramChannelId}:${telegramMessageId}`, {
          telegramChannelId: placement.telegramChannelId,
          telegramMessageId,
        });
      }
    }
  }
  if (!keys.size)
    return new Map<string, Awaited<ReturnType<typeof load>>[number]>();
  const posts = await load(prisma, workspaceId, [...keys.values()]);
  return new Map(
    posts.map((post) => [
      `${post.telegramChannelId}:${post.telegramMessageId}`,
      post,
    ]),
  );
}

function load(
  prisma: PrismaService,
  workspaceId: string,
  keys: Array<{ telegramChannelId: string; telegramMessageId: string }>,
) {
  return prisma.telegramPost.findMany({
    where: { workspaceId, OR: keys },
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      telegramMessageId: true,
      viewsCount: true,
      forwardsCount: true,
      reactionsCount: true,
      commentsCount: true,
      postDate: true,
    },
  });
}
