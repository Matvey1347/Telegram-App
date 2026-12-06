import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacement,
  type TelegramManagedPost,
} from '@prisma/client';
import { nextAdSaleEditVersion } from './telegram-ad-sale-payment-write';

export type PlacementWriteFence = (
  tx: Prisma.TransactionClient,
  workspaceId: string,
) => Promise<void>;

type PlacementSnapshot = TelegramAdSalePlacement & {
  managedPost?: Pick<TelegramManagedPost, 'status' | 'scheduledAt'> | null;
};

/** Pin local edits to both the exact version and publication identity. */
export function prepareLocalPlacementEditFence(
  placement: PlacementSnapshot,
  data: Pick<Prisma.TelegramAdSalePlacementUpdateInput, 'updatedAt'>,
  options: {
    reschedulesManagedPost: boolean;
    freshMissed: boolean;
    financialChanged: boolean;
    expectedUpdatedAt?: string;
  },
) {
  const {
    reschedulesManagedPost,
    freshMissed,
    financialChanged,
    expectedUpdatedAt,
  } = options;
  const { id: placementId, workspaceId, telegramAdSaleId: saleId } = placement;
  // A preflight version check alone is not a CAS. Local edits pin the exact
  // row read above in the actual write and advance the version even within the
  // same millisecond. Remote reschedule has a separate reconciliation contract
  // and must not be made replayable by this local-only fence.
  const pureMissed =
    freshMissed &&
    !financialChanged &&
    expectedUpdatedAt === undefined &&
    Object.keys(data).every((field) => field === 'status');
  const localVersion =
    !reschedulesManagedPost && !pureMissed ? placement.updatedAt : null;
  // Publication/projector and older binaries may write in the same millisecond.
  // Pin the lifecycle and business snapshot as well as the local edit version.
  const localVersionWhere = localVersion
    ? {
        updatedAt: localVersion,
        status: placement.status,
        managedPostId: placement.managedPostId,
        telegramPostId: placement.telegramPostId,
        scheduledAt: placement.scheduledAt,
        scheduledManagedAt: placement.scheduledManagedAt,
        publishedAt: placement.publishedAt,
        deletedAt: placement.deletedAt,
        plannedDeleteAt: placement.plannedDeleteAt,
        telegramAdProductId: placement.telegramAdProductId,
        topDurationMinutesSnapshot: placement.topDurationMinutesSnapshot,
        feedDurationHoursSnapshot: placement.feedDurationHoursSnapshot,
        deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
        isPermanentSnapshot: placement.isPermanentSnapshot,
        timezone: placement.timezone,
        pricingMode: placement.pricingMode,
        expectedViews: placement.expectedViews,
        agreedPrice: placement.agreedPrice,
        currency: placement.currency,
        recommendedPrice: placement.recommendedPrice,
        minimumPrice: placement.minimumPrice,
        quotedCpm: placement.quotedCpm,
        manualPriceReason: placement.manualPriceReason,
      }
    : {};
  const guardLocalPost = async (tx: Prisma.TransactionClient) => {
    if (!localVersion || !placement.managedPostId) return;
    // Same lock order as native publication: placement then scoped post.
    // NOWAIT: an active publication claim must not wait for an edit.
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM "TelegramAdSalePlacement"
      WHERE id=${placementId} AND "workspaceId"=${workspaceId} AND "telegramAdSaleId"=${saleId}
      FOR UPDATE NOWAIT
    `);
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM "TelegramManagedPost"
      WHERE id=${placement.managedPostId} AND "workspaceId"=${workspaceId}
        AND "telegramChannelId"=${placement.telegramChannelId}
      FOR SHARE NOWAIT
    `);
    const post = await tx.telegramManagedPost.findFirst({
      where: {
        id: placement.managedPostId,
        workspaceId,
        telegramChannelId: placement.telegramChannelId,
      },
      select: { status: true, scheduledAt: true },
    });
    if (
      !post ||
      !placement.managedPost ||
      post.status !== placement.managedPost.status ||
      post.scheduledAt?.getTime() !==
        placement.managedPost.scheduledAt?.getTime()
    )
      throw new ConflictException(
        'Managed post changed before local placement edit; reload and retry',
      );
  };
  if (localVersion && Object.keys(data).length)
    data.updatedAt = nextAdSaleEditVersion(localVersion);

  return { localVersion, localVersionWhere, guardLocalPost };
}
