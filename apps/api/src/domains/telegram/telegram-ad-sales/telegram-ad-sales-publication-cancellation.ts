import { ConflictException, NotFoundException } from '@nestjs/common';
import { TelegramAdPlacementStatus } from '@prisma/client';
import { takePostOff } from './telegram-ad-placement-cancellation';
import { withOwnPosts } from './telegram-ad-sales-own-posts';
import {
  holdPostForRemoval,
  releaseHeldPosts,
  type RemovalHold,
} from './telegram-ad-sales-sold-post';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

const UNPUBLISHED: TelegramAdPlacementStatus[] = [
  TelegramAdPlacementStatus.DRAFT,
  TelegramAdPlacementStatus.RESERVED,
  TelegramAdPlacementStatus.SCHEDULED,
];

type Placement = {
  id: string;
  telegramChannelId: string;
  managedPostId: string | null;
  telegramPostId: string | null;
};

/**
 * A cancelled placement that still owns a post counts too: an earlier version
 * of this action only returned the post to drafts.
 */
export const hasPublicationToCancel = (
  placement: Pick<Placement, 'managedPostId'> & {
    status: TelegramAdPlacementStatus;
  },
) =>
  UNPUBLISHED.includes(placement.status) ||
  (placement.status === TelegramAdPlacementStatus.CANCELLED &&
    Boolean(placement.managedPostId));

/** The placements of a deal as the cancellation of its publications sees them. */
export async function getSalePublications(
  operations: Pick<TelegramAdSalesOperations, 'getSaleDetails' | 'workspace'>,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  return {
    title: sale.title || sale.advertiserName,
    placements: sale.placements.map((placement) => ({
      id: placement.id,
      status: placement.status,
      scheduledAt: placement.scheduledAt,
      telegramChannelId: placement.telegramChannelId,
      managedPostId: placement.managedPostId,
    })),
  };
}

type Operations = Pick<
  TelegramAdSalesOperations,
  | 'invalidateAvailabilityCache'
  | 'prisma'
  | 'telegramManagedPostMoveService'
  | 'telegramManagedPostPublicationService'
>;

/**
 * Takes the waiting post of one placement off and only then cancels the
 * placement. A post that went out meanwhile is refused: dropping our copy of it
 * would leave the ad in the channel with nobody to remove it. Stopped halfway,
 * it leaves a placement without its post, which the next run only cancels.
 */
export async function cancelPlacementPublication(
  operations: Operations,
  scope: { userId: string; workspaceId: string; saleId: string },
  placement: Placement,
) {
  const { prisma } = operations;
  const { userId, workspaceId, saleId } = scope;
  const { managedPostId } = placement;
  let hold: RemovalHold | undefined;
  try {
    if (managedPostId) {
      // The post of a cancelled ad can be sold again while the others are deleted.
      hold = await holdPostForRemoval(
        prisma,
        { workspaceId, saleId },
        placement,
      );
      await takePostOff(operations, userId, workspaceId, {
        channelId: placement.telegramChannelId,
        postId: managedPostId,
      });
    }
    const { count } = await prisma.telegramAdSalePlacement.updateMany({
      where: {
        id: placement.id,
        workspaceId,
        telegramAdSaleId: saleId,
        status: { in: [...UNPUBLISHED, TelegramAdPlacementStatus.CANCELLED] },
      },
      data: {
        status: TelegramAdPlacementStatus.CANCELLED,
        // The database relation also uses onDelete: SetNull. Set this
        // explicitly so the placement cannot retain a local publication
        // reference if deletion semantics change in a future migration.
        managedPostId: null,
        scheduledManagedAt: null,
      },
    });
    if (!count) {
      throw new ConflictException(
        'The placement changed while it was being cancelled. Reload the deal.',
      );
    }
  } finally {
    if (hold) await releaseHeldPosts(prisma, [hold]);
    operations.invalidateAvailabilityCache(workspaceId);
  }
}

const owner = { select: { workspaceId: true, telegramChannelId: true } };

/** The same for a placement known by its id, read anew. */
export async function cancelPublication(
  operations: Operations & Pick<TelegramAdSalesOperations, 'workspace'>,
  userId: string,
  saleId: string,
  placementId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.prisma.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      managedPostId: true,
      telegramPostId: true,
      managedPost: owner,
      telegramPost: owner,
    },
  });
  if (!placement) {
    throw new NotFoundException('Telegram ad sale placement not found');
  }
  await cancelPlacementPublication(
    operations,
    { userId, workspaceId, saleId },
    // A post that was moved to another channel is no longer this ad's.
    withOwnPosts(placement),
  );
}
