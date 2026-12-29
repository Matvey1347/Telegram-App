import { ConflictException, NotFoundException } from '@nestjs/common';
import { TelegramAdPlacementStatus } from '@prisma/client';
import {
  CancellationUnfinished,
  takePostOff,
} from './telegram-ad-placement-cancellation';
import { withOwnPosts } from './telegram-ad-sales-own-posts';
import {
  holdPostForRemoval,
  PostBeingRemovedException,
  releaseHeldPosts,
  type RemovalHold,
} from './telegram-ad-sales-sold-post';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

const UNPUBLISHED: TelegramAdPlacementStatus[] = [
  TelegramAdPlacementStatus.DRAFT,
  TelegramAdPlacementStatus.RESERVED,
  TelegramAdPlacementStatus.SCHEDULED,
];

/**
 * A cancelled placement that still owns a post counts too: an earlier version
 * of this action only returned the post to drafts.
 */
export const hasPublicationToCancel = (placement: {
  status: TelegramAdPlacementStatus;
  managedPostId: string | null;
}) =>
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
  | 'workspace'
>;

/** The post is in the channel: only its own deletion may take it off. */
export class PublicationAlreadyOutException extends ConflictException {
  constructor() {
    super('The post is already published');
  }
}

/** Nothing is refused for good: another removal has yet to end, or to be given up. */
export const isCancellationPending = (error: unknown) =>
  error instanceof PostBeingRemovedException ||
  error instanceof CancellationUnfinished;

const NO_HOLD = { lastDeletionAttemptAt: null, lastDeletionError: null };
const owner = { select: { workspaceId: true, telegramChannelId: true } };

/**
 * Takes the waiting post of one placement off and only then cancels the
 * placement. A post that went out meanwhile is refused: dropping our copy of it
 * would leave the ad in the channel with nobody to remove it.
 *
 * It may be called again after a process stopped halfway. `resumedSince` is
 * the start of the caller's own work on the deal: a hold set since then was left
 * by its earlier run and is taken over instead of being waited for.
 */
export async function cancelPublication(
  operations: Operations,
  userId: string,
  saleId: string,
  placementId: string,
  resumedSince?: Date,
) {
  const { prisma } = operations;
  const workspaceId = await operations.workspace(userId);
  const where = { id: placementId, workspaceId, telegramAdSaleId: saleId };
  const row = await prisma.telegramAdSalePlacement.findFirst({
    where,
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      managedPostId: true,
      telegramPostId: true,
      managedPost: {
        select: { ...owner.select, deliveryClaimOwner: true },
      },
      telegramPost: owner,
      lastDeletionAttemptAt: true,
      lastDeletionError: true,
    },
  });
  if (!row) throw new NotFoundException('Telegram ad sale placement not found');
  // A post that was moved to another channel is no longer this ad's.
  const placement = withOwnPosts(row);
  const { managedPostId: postId, managedPost } = placement;
  const left = row.lastDeletionError === null && row.lastDeletionAttemptAt;
  const mine =
    left && resumedSince && left >= resumedSince ? { since: left } : undefined;
  let hold: RemovalHold | undefined;
  try {
    if (postId) {
      // The post of a cancelled ad can be sold again while the others are deleted.
      hold = await holdPostForRemoval(
        prisma,
        { workspaceId, saleId },
        placement,
        mine,
      );
      // Releasing must not bring the hold of the stopped run back.
      if (mine) hold = { ...hold, before: NO_HOLD };
      // A cancellation stopped after it had asked Telegram: find out what it did.
      const outcome = managedPost?.deliveryClaimOwner?.startsWith(
        'native-cancel:',
      )
        ? await operations.telegramManagedPostPublicationService.settleNativeCancellation(
            workspaceId,
            postId,
          )
        : null;
      if (outcome === 'UNKNOWN') throw new CancellationUnfinished();
      if (outcome !== 'DELETED')
        await takePostOff(operations, userId, workspaceId, {
          channelId: placement.telegramChannelId,
          postId,
        });
    }
    const { count } = await prisma.telegramAdSalePlacement.updateMany({
      where: {
        ...where,
        status: { in: [...UNPUBLISHED, TelegramAdPlacementStatus.CANCELLED] },
        // Deleting the post cleared the link. A post linked meanwhile must not
        // be left waiting with no ad behind it.
        OR: [{ managedPostId: null }, { managedPostId: row.managedPostId }],
      },
      data: {
        status: TelegramAdPlacementStatus.CANCELLED,
        managedPostId: null,
        scheduledManagedAt: null,
      },
    });
    if (!count) {
      throw new ConflictException(
        'The placement changed while it was being cancelled. Reload the deal.',
      );
    }
  } catch (error) {
    const out = await isOut(prisma, where).catch(() => false);
    throw out ? new PublicationAlreadyOutException() : error;
  } finally {
    if (hold) await releaseHeldPosts(prisma, [hold]);
    operations.invalidateAvailabilityCache(workspaceId);
  }
}

/** Whether the ad is in the channel by now, whichever record says so first. */
async function isOut(
  prisma: Operations['prisma'],
  where: { id: string; workspaceId: string; telegramAdSaleId: string },
) {
  const published = await prisma.telegramAdSalePlacement.findFirst({
    where: {
      ...where,
      OR: [
        {
          status: {
            in: [
              TelegramAdPlacementStatus.PUBLISHED,
              TelegramAdPlacementStatus.COMPLETED,
            ],
          },
        },
        { managedPost: { status: 'PUBLISHED' } },
      ],
    },
    select: { id: true },
  });
  return Boolean(published);
}
