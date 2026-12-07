import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export async function writePostHypothesisLinks(
  tx: Prisma.TransactionClient,
  scope: { workspaceId: string; channelId: string; postId: string },
  hypothesisIds: string[],
) {
  const ids = [...new Set(hypothesisIds)];
  const count = await tx.telegramContentHypothesis.count({
    where: {
      id: { in: ids },
      workspaceId: scope.workspaceId,
      telegramChannelId: scope.channelId,
    },
  });
  if (count !== ids.length)
    throw new BadRequestException(
      'One or more hypotheses do not belong to this channel',
    );
  await tx.telegramManagedPostContentHypothesis.deleteMany({
    where: { managedPostId: scope.postId },
  });
  if (ids.length)
    await tx.telegramManagedPostContentHypothesis.createMany({
      data: ids.map((hypothesisId) => ({
        managedPostId: scope.postId,
        hypothesisId,
      })),
    });
  return ids;
}
