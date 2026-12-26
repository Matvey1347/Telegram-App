import type { PrismaService } from '../../../prisma/prisma.service';

type RemovablePost = { id: string; telegramMessageIds: string[] };

/** Asked before every deletion request, however many a list of messages takes. */
export type ManagedPostRemovalGuard = {
  /** The messages that may still be deleted. */
  keep: (messageIds: number[]) => Promise<number[]>;
  /** These messages are gone from Telegram. */
  removed: (messageIds: number[]) => void;
};

/** Which of these posts are still to be removed, read at the moment of asking. */
export type RemovalDueReader = (postIds: string[]) => Promise<string[]>;

/** The term is kept in the post itself. */
export const dueByOwnTerm =
  (
    prisma: Pick<PrismaService, 'telegramManagedPost'>,
    workspaceId: string,
    dueAt: Date,
  ): RemovalDueReader =>
  async (postIds) => {
    const due = await prisma.telegramManagedPost.findMany({
      where: { id: { in: postIds }, workspaceId, deleteAt: { lte: dueAt } },
      select: { id: true },
    });
    return due.map((post) => post.id);
  };

/**
 * Reads the removal time again while a deletion runs: a person can move it after
 * the posts were chosen. Without a reader the caller deletes regardless of it.
 */
export class ManagedPostRemovalDeadline {
  /** Posts whose removal time was moved. They are neither deleted nor failed. */
  readonly moved = new Set<string>();

  constructor(private readonly readDue?: RemovalDueReader) {}

  async stillDue<T extends { id: string }>(posts: T[]): Promise<T[]> {
    const chosen = posts.filter((post) => !this.moved.has(post.id));
    if (!this.readDue || !chosen.length) return chosen;
    const dueIds = new Set(await this.readDue(chosen.map((post) => post.id)));
    return chosen.filter((post) => {
      if (!dueIds.has(post.id)) this.moved.add(post.id);
      return dueIds.has(post.id);
    });
  }

  /** A post that already lost a message is finished, never left in pieces. */
  guard(posts: RemovablePost[]) {
    const gone = new Set<number>();
    const idsOf = (post: RemovablePost) => post.telegramMessageIds.map(Number);
    // A message of a moved post can be gone only because another post shared it.
    const started = (post: RemovablePost) =>
      !this.moved.has(post.id) && idsOf(post).some((id) => gone.has(id));
    return {
      started,
      finished: (post: RemovablePost) =>
        started(post) && idsOf(post).every((id) => gone.has(id)),
      keep: async (messageIds: number[]) => {
        const wanted = new Set(messageIds);
        const asked = posts.filter((post) =>
          idsOf(post).some((id) => wanted.has(id)),
        );
        const due = await this.stillDue(asked.filter((post) => !started(post)));
        const allowed = new Set(
          [...asked.filter(started), ...due].flatMap(idsOf),
        );
        return messageIds.filter((id) => allowed.has(id));
      },
      removed: (messageIds: number[]) =>
        messageIds.forEach((id) => gone.add(id)),
    };
  }
}
