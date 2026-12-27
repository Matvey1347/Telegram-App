import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';

type LinkedPost = { workspaceId: string; telegramChannelId: string } | null;

/**
 * The placement with only the posts of its own workspace and channel. Post links
 * are plain foreign keys, so a wrong one could point at a post of another
 * workspace, or at a post that was moved to another channel: such a post must not
 * be shown, counted or changed, and its id must not leave either. Message ids of
 * another channel would delete unrelated messages here.
 * Select `workspaceId` and `telegramChannelId` of the posts.
 */
export function withOwnPosts<
  T extends {
    workspaceId: string;
    telegramChannelId: string;
    managedPostId?: string | null;
    telegramPostId?: string | null;
    managedPost?: LinkedPost;
    telegramPost?: LinkedPost;
  },
>(placement: T): T {
  const foreign = (post?: LinkedPost) =>
    !!post &&
    (post.workspaceId !== placement.workspaceId ||
      post.telegramChannelId !== placement.telegramChannelId);
  return {
    ...placement,
    ...(foreign(placement.managedPost)
      ? { managedPost: null, managedPostId: null }
      : {}),
    ...(foreign(placement.telegramPost)
      ? { telegramPost: null, telegramPostId: null }
      : {}),
  };
}

/**
 * The same for a row that a write has just returned: it comes without its posts,
 * so ask who owns them before the ids leave in an answer.
 */
export async function withOwnPostIds<
  T extends {
    workspaceId: string;
    telegramChannelId: string;
    managedPostId: string | null;
    telegramPostId: string | null;
  },
>(
  prisma: Pick<PrismaService, 'telegramManagedPost' | 'telegramPost'>,
  placement: T,
): Promise<T> {
  const owner = { select: { workspaceId: true, telegramChannelId: true } };
  const { managedPostId, telegramPostId } = placement;
  const [managedPost, telegramPost] = await Promise.all([
    managedPostId
      ? prisma.telegramManagedPost.findUnique({
          where: { id: managedPostId },
          ...owner,
        })
      : null,
    telegramPostId
      ? prisma.telegramPost.findUnique({
          where: { id: telegramPostId },
          ...owner,
        })
      : null,
  ]);
  const own = withOwnPosts({ ...placement, managedPost, telegramPost });
  return {
    ...placement,
    managedPostId: own.managedPostId,
    telegramPostId: own.telegramPostId,
  };
}

/**
 * Posts an edit links must be posts of the placement's own channel. A link that
 * stays is not checked again: pass a placement read through `withOwnPosts`.
 * Returns the managed post that replaces the current one.
 */
export async function assertOwnPosts(
  prisma: Pick<PrismaService, 'telegramManagedPost' | 'telegramPost'>,
  placement: {
    workspaceId: string;
    telegramChannelId: string;
    managedPostId: string | null;
    telegramPostId: string | null;
  },
  dto: { managedPostId?: string | null; telegramPostId?: string | null },
) {
  const own = (id: string) => ({
    where: {
      id,
      workspaceId: placement.workspaceId,
      telegramChannelId: placement.telegramChannelId,
    },
  });
  const replacement =
    dto.managedPostId && dto.managedPostId !== placement.managedPostId
      ? await prisma.telegramManagedPost.findFirst({
          ...own(dto.managedPostId),
          select: { id: true, status: true, scheduledAt: true },
        })
      : undefined;
  if (replacement === null)
    throw new NotFoundException('Managed post not found');
  if (
    dto.telegramPostId &&
    dto.telegramPostId !== placement.telegramPostId &&
    !(await prisma.telegramPost.findFirst({
      ...own(dto.telegramPostId),
      select: { id: true },
    }))
  )
    throw new NotFoundException('Telegram post not found');
  return replacement;
}
