import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export async function writePostHypothesisLinks(
  tx: Prisma.TransactionClient,
  scope: { workspaceId: string; channelId: string; postId: string },
  hypothesisIds: string[],
  expectedHypothesisIds?: string[],
) {
  if (expectedHypothesisIds) {
    // Lock the parent against FK inserts and the existing links against deletes.
    await tx.$queryRaw`SELECT "id" FROM "TelegramManagedPost"
      WHERE "id" = ${scope.postId} AND "workspaceId" = ${scope.workspaceId}
        AND "telegramChannelId" = ${scope.channelId} FOR UPDATE`;
    const links = await tx.$queryRaw<Array<{ hypothesisId: string }>>`
      SELECT "hypothesisId" FROM "TelegramManagedPostContentHypothesis"
      WHERE "managedPostId" = ${scope.postId} ORDER BY "hypothesisId" FOR UPDATE`;
    if (
      links.length !== expectedHypothesisIds.length ||
      links.some(
        (link, index) => link.hypothesisId !== expectedHypothesisIds[index],
      )
    )
      throw new ConflictException(
        'Draft hypothesis links changed after admission',
      );
  }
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
