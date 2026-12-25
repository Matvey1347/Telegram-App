import type { PrismaService } from '../../../prisma/prisma.service';

type RemovablePost = { id: string; telegramMessageIds: string[] };

/** Asked before every deletion request, however many a list of messages takes. */
export type ManagedPostRemovalGuard = {
  /** The messages that may still be deleted. */
  keep: (messageIds: number[]) => Promise<number[]>;
  /** These messages are gone from Telegram. */
  removed: (messageIds: number[]) => void;
};

/**
 * Reads the removal time again while a deletion runs: a person can move it after
 * the posts were chosen. Without `dueAt` the caller deletes regardless of it.
 */
export class ManagedPostRemovalDeadline {
  /** Posts whose removal time was moved. They are neither deleted nor failed. */
  readonly moved = new Set<string>();

  constructor(
    private readonly prisma: Pick<PrismaService, 'telegramManagedPost'>,
    private readonly workspaceId: string,
    private readonly dueAt?: Date,
  ) {}

  async stillDue<T extends { id: string }>(posts: T[]): Promise<T[]> {
    const { dueAt } = this;
    const chosen = posts.filter((post) => !this.moved.has(post.id));
    if (!dueAt || !chosen.length) return chosen;
    const due = await this.prisma.telegramManagedPost.findMany({
      where: {
        id: { in: chosen.map((post) => post.id) },
        workspaceId: this.workspaceId,
        deleteAt: { lte: dueAt },
      },
      select: { id: true },
    });
    const dueIds = new Set(due.map((post) => post.id));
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
