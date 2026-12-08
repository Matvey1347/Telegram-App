import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacement,
  type TelegramManagedPost,
} from '@prisma/client';
import type { TelegramAdSalePlacementLocalRescheduleEvidence } from '@telegram-system/shared';
import { persistLocalManagedPostScheduleInTransaction } from '../telegram-channels/telegram-managed-post-schedule-admission';

type PlacementSnapshot = TelegramAdSalePlacement & {
  managedPost?: Pick<
    TelegramManagedPost,
    'updatedAt' | 'scheduledAt' | 'sourceId'
  > | null;
};

export async function rescheduleLocalAdPlacement(
  tx: Prisma.TransactionClient,
  placement: PlacementSnapshot,
  nextScheduledAt: Date,
): Promise<TelegramAdSalePlacementLocalRescheduleEvidence> {
  const { id: placementId, workspaceId, telegramAdSaleId: saleId } = placement;
  const snapshot = placement.managedPost;
  if (!snapshot?.sourceId || !snapshot.scheduledAt || !placement.managedPostId)
    throw new ConflictException(
      'The original LOCAL placement schedule changed.',
    );
  const post = await tx.telegramManagedPost.findFirst({
    where: {
      id: placement.managedPostId,
      workspaceId,
      telegramChannelId: placement.telegramChannelId,
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      sourceType: 'BOT',
      sourceId: snapshot.sourceId,
      updatedAt: snapshot.updatedAt,
      scheduledAt: snapshot.scheduledAt,
      telegramRemoteStatus: 'NONE',
      publishedAt: null,
      deliveryClaimOwner: null,
      nativeScheduleLineageRequired: false,
      postBatchDelivery: { is: null },
      mutualPromotionDelivery: { is: null },
      adSalePlacements: {
        every: { id: placementId, workspaceId, telegramAdSaleId: saleId },
        some: { id: placementId },
      },
      sendOperations: { none: {} },
      telegramMessageIds: { isEmpty: true },
      telegramScheduledMessageIds: { isEmpty: true },
    },
  });
  if (!post?.sourceId)
    throw new ConflictException(
      'The original LOCAL placement schedule changed.',
    );
  const result = await persistLocalManagedPostScheduleInTransaction(
    tx,
    post,
    nextScheduledAt,
    { sourceType: 'BOT', sourceId: post.sourceId },
    undefined,
    undefined,
    null,
  );
  return {
    managedPostId: post.id,
    sourceId: post.sourceId,
    originalScheduledAt: snapshot.scheduledAt.toISOString(),
    scheduledAt: nextScheduledAt.toISOString(),
    originalPlacementScheduledAt: placement.scheduledAt.toISOString(),
    expectedRevision: snapshot.updatedAt.toISOString(),
    resultRevision: result.updatedAt.toISOString(),
  };
}
