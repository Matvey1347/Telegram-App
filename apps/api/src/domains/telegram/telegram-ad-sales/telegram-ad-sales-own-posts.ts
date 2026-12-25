import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';

type LinkedPost = { workspaceId: string } | null;

/**
 * The placement with only the posts of its own workspace. Post links are plain
 * foreign keys, so a wrong one could point at a post of another workspace: such
 * a post must not be shown, counted or changed. Select `workspaceId` of the posts.
 */
export function withOwnPosts<
  T extends {
    workspaceId: string;
    managedPost?: LinkedPost;
    telegramPost?: LinkedPost;
  },
>(placement: T): T {
  const foreign = (post?: LinkedPost) =>
    !!post && post.workspaceId !== placement.workspaceId;
  return {
    ...placement,
    ...(foreign(placement.managedPost) ? { managedPost: null } : {}),
    ...(foreign(placement.telegramPost) ? { telegramPost: null } : {}),
  };
}

/** Posts an edit links must be posts of the placement's own channel. */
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
    select: { id: true },
  });
  if (
    dto.managedPostId &&
    dto.managedPostId !== placement.managedPostId &&
    !(await prisma.telegramManagedPost.findFirst(own(dto.managedPostId)))
  )
    throw new NotFoundException('Managed post not found');
  if (
    dto.telegramPostId &&
    dto.telegramPostId !== placement.telegramPostId &&
    !(await prisma.telegramPost.findFirst(own(dto.telegramPostId)))
  )
    throw new NotFoundException('Telegram post not found');
}
