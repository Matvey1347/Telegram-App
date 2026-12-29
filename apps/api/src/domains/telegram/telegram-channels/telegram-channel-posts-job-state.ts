import type { PrismaService } from '../../../prisma/prisma.service';

export type ChannelPostState = {
  id: string;
  status: string;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  /** It was planned or out at some moment since the request and is a draft now. */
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
  // Every way back to drafts first keeps a copy of the post as it was. One that
  // went out by its own schedule and was taken back since must not go out again.
  const copies = drafts.length
    ? await prisma.telegramManagedPostRevision.findMany({
        where: {
          telegramManagedPostId: { in: drafts.map(({ id }) => id) },
          workspaceId: channel.workspaceId,
          status: { in: ['SCHEDULED', 'PUBLISHED'] },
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
