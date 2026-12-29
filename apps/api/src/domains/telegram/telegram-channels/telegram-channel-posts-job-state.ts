import type { PrismaService } from '../../../prisma/prisma.service';

export type ChannelPostState = {
  id: string;
  status: string;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  /** It had a time at some moment since the request and has none now. */
  takenBack: boolean;
};

/** What the posts of a job are now, compared with the moment it was asked for. */
export async function readChannelPostStates(
  prisma: PrismaService,
  channel: { workspaceId: string; telegramChannelId: string },
  ids: string[],
  askedAt: Date,
): Promise<ChannelPostState[]> {
  const posts = await prisma.telegramManagedPost.findMany({
    where: { id: { in: ids }, ...channel },
    select: { id: true, status: true, scheduledAt: true, publishedAt: true },
  });
  const drafts = posts.filter(({ status }) => status === 'DRAFT');
  // Every way back to drafts first keeps a copy of the scheduled post.
  const copies = drafts.length
    ? await prisma.telegramManagedPostRevision.findMany({
        where: {
          telegramManagedPostId: { in: drafts.map(({ id }) => id) },
          workspaceId: channel.workspaceId,
          status: 'SCHEDULED',
          createdAt: { gte: askedAt },
        },
        select: { telegramManagedPostId: true },
        distinct: ['telegramManagedPostId'],
      })
    : [];
  const takenBack = new Set(
    copies.map(({ telegramManagedPostId }) => telegramManagedPostId),
  );
  return posts.map((post) => ({ ...post, takenBack: takenBack.has(post.id) }));
}
