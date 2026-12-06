import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  type TelegramManagedPost,
  TelegramManagedPostStatus,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { ManagedPostScheduleCheckpointConflict } from '../telegram-channels/telegram-managed-post-schedule-admission';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';

export async function loadAdPublicationPlacement(
  prisma: PrismaService,
  workspaceId: string,
  saleId: string,
  placementId: string,
) {
  const placement = await prisma.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
    include: {
      managedPost: {
        include: { scheduleAdmission: { select: { postId: true } } },
      },
    },
  });
  if (!placement)
    throw new NotFoundException('Telegram ad sale placement not found');
  return placement;
}

export type AdPublicationPlacement = Awaited<
  ReturnType<typeof loadAdPublicationPlacement>
>;

export type AcceptedCheckoutPlacement = {
  channelId: string;
  bookedAt: Date;
};

export type CheckoutDraftAttachment = AcceptedCheckoutPlacement & {
  afterAttachment: (
    tx: Prisma.TransactionClient,
    postId: string,
  ) => Promise<void>;
};

export type ScheduleAdPlacementOptions = {
  confirm?: boolean;
  checkout?: AcceptedCheckoutPlacement & {
    managedPostId: string;
    beforeNativeDispatch: (tx: Prisma.TransactionClient) => Promise<void>;
    beforeFailurePersist?: (tx: Prisma.TransactionClient) => Promise<void>;
    afterProjection: (tx: Prisma.TransactionClient) => Promise<void>;
  };
};

export function assertAcceptedCheckoutPlacement(
  placement: {
    telegramChannelId: string;
    scheduledAt: Date;
    status: TelegramAdPlacementStatus;
  },
  accepted: AcceptedCheckoutPlacement,
) {
  if (
    placement.telegramChannelId !== accepted.channelId ||
    placement.scheduledAt.getTime() !== accepted.bookedAt.getTime() ||
    placement.status !== TelegramAdPlacementStatus.RESERVED
  )
    throw new ConflictException(
      'The booked advertising placement has changed.',
    );
}

export function getCheckoutPlacementSale(
  prisma: PrismaService,
  workspaceId: string,
  saleId: string,
  placementId: string,
) {
  return prisma.telegramAdSale.findFirst({
    where: { id: saleId, workspaceId },
    select: {
      id: true,
      status: true,
      assignedMemberId: true,
      title: true,
      advertiserName: true,
      placements: {
        where: { id: placementId, workspaceId },
        select: {
          id: true,
          status: true,
          telegramChannelId: true,
          scheduledAt: true,
          updatedAt: true,
          isPermanentSnapshot: true,
          deleteAfterHoursSnapshot: true,
          managedPostId: true,
          managedPost: { select: { status: true, scheduledAt: true } },
        },
      },
    },
  });
}

type PlacementScheduleSnapshot = Pick<
  AdPublicationPlacement,
  | 'id'
  | 'workspaceId'
  | 'telegramAdSaleId'
  | 'telegramChannelId'
  | 'managedPostId'
  | 'scheduledAt'
  | 'updatedAt'
>;

export function isAdSalePlacementWriteConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const meta = error.meta as
    | {
        code?: string;
        driverAdapterError?: { cause?: { originalCode?: string } };
      }
    | undefined;
  const sqlState = meta?.code ?? meta?.driverAdapterError?.cause?.originalCode;
  return (
    error.code === 'P2025' ||
    error.code === 'P2034' ||
    (error.code === 'P2010' && (sqlState === '55P03' || sqlState === '40P01'))
  );
}

export async function assertAdPlacementScheduleAdmission(
  tx: Prisma.TransactionClient,
  placement: PlacementScheduleSnapshot,
) {
  const conflict = () =>
    new ManagedPostScheduleCheckpointConflict(
      'The placement changed before the schedule was accepted. Reload the sale.',
    );
  try {
    // Sale deletion may hold this row and then need the managed post.
    const [booked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT booked."id" FROM "TelegramAdSalePlacement" booked
      JOIN "TelegramAdSale" sale ON sale."id" = booked."telegramAdSaleId"
        AND sale."workspaceId" = booked."workspaceId"
      WHERE booked."id" = ${placement.id}
        AND booked."workspaceId" = ${placement.workspaceId}
        AND booked."telegramAdSaleId" = ${placement.telegramAdSaleId}
        AND booked."telegramChannelId" = ${placement.telegramChannelId}
        AND booked."managedPostId" = ${placement.managedPostId}
        AND booked."scheduledAt" = (${placement.scheduledAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND booked."updatedAt" = (${placement.updatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND booked."status" = 'RESERVED'
        AND sale."status" IN ('RESERVED', 'CONFIRMED', 'IN_PROGRESS')
      FOR NO KEY UPDATE OF booked NOWAIT
    `;
    if (!booked) throw conflict();
  } catch (error) {
    if (isAdSalePlacementWriteConflict(error)) throw conflict();
    throw error;
  }
}

/** Project a schedule the managed post has already accepted without resending it. */
export async function recoverAcceptedAdPlacementSchedule(
  prisma: PrismaService,
  placement: PlacementScheduleSnapshot,
  afterProjection?: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const [scheduled] = await tx.$queryRaw<{ id: string }[]>`
        SELECT post."id"
        FROM "TelegramAdSalePlacement" booked
        JOIN "TelegramAdSale" sale ON sale."id" = booked."telegramAdSaleId"
          AND sale."workspaceId" = booked."workspaceId"
        JOIN "TelegramManagedPost" post ON post."id" = booked."managedPostId"
        WHERE booked."id" = ${placement.id}
          AND booked."workspaceId" = ${placement.workspaceId}
          AND booked."telegramAdSaleId" = ${placement.telegramAdSaleId}
          AND booked."telegramChannelId" = ${placement.telegramChannelId}
          AND booked."managedPostId" = ${placement.managedPostId}
          AND booked."scheduledAt" = (${placement.scheduledAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
          AND booked."updatedAt" = (${placement.updatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
          AND booked."status" = 'RESERVED'
          AND sale."status" IN ('RESERVED', 'CONFIRMED', 'IN_PROGRESS')
          AND post."workspaceId" = booked."workspaceId"
          AND post."telegramChannelId" = booked."telegramChannelId"
          AND post."scheduledAt" = booked."scheduledAt"
          AND post."status" = 'SCHEDULED'
          AND post."deliveryClaimOwner" IS NULL
          AND post."deliveryClaimExpiresAt" IS NULL
          AND post."sourceType" IS NOT NULL AND post."sourceId" IS NOT NULL
          AND (
            (post."scheduleMode" = 'LOCAL' AND post."sourceType" = 'BOT' AND post."telegramRemoteStatus" = 'NONE'
              AND cardinality(post."telegramScheduledMessageIds") = 0)
            OR (post."scheduleMode" = 'TELEGRAM_NATIVE'
              AND post."sourceType" = 'MTPROTO' AND post."telegramRemoteStatus" = 'SCHEDULED'
              AND cardinality(post."telegramScheduledMessageIds") > 0)
          )
          AND NOT EXISTS (
            SELECT 1 FROM "TelegramManagedPostScheduleAdmission" pending
            WHERE pending."postId" = post."id"
          )
        FOR UPDATE OF booked NOWAIT FOR SHARE OF post NOWAIT
      `;
      if (!scheduled)
        throw new ConflictException(
          'The managed post schedule could not be confirmed. Reload the sale.',
        );
      const updated = await tx.telegramAdSalePlacement.update({
        where: {
          id: placement.id,
          workspaceId: placement.workspaceId,
          telegramAdSaleId: placement.telegramAdSaleId,
          telegramChannelId: placement.telegramChannelId,
          managedPostId: placement.managedPostId,
          scheduledAt: placement.scheduledAt,
          updatedAt: placement.updatedAt,
          status: TelegramAdPlacementStatus.RESERVED,
        },
        data: {
          status: TelegramAdPlacementStatus.SCHEDULED,
          scheduledManagedAt: placement.scheduledAt,
          plannedDeleteAt: null,
        },
        include: { paymentAllocations: { include: { payment: true } } },
      });
      await afterProjection?.(tx);
      return updated;
    });
  } catch (error) {
    if (isAdSalePlacementWriteConflict(error))
      throw new ConflictException(
        'Placement is changing during schedule reconciliation. Reload the sale.',
      );
    throw error;
  }
}

export async function publishAdPlacement(
  prisma: PrismaService,
  placement: AdPublicationPlacement,
  publish: () => Promise<{ publishedAt: Date | null }>,
) {
  if (!placement.managedPostId)
    throw new BadRequestException('Managed post is required');
  if (placement.status === TelegramAdPlacementStatus.CANCELLED)
    throw new ConflictException('A cancelled placement cannot be published.');
  if (placement.managedPost?.scheduleAdmission)
    throw new ConflictException(
      'The previous Telegram schedule needs reconciliation before this placement can be published.',
    );
  const publication = await publish();
  const publishedAt = publication.publishedAt ?? new Date();
  return prisma.telegramAdSalePlacement.update({
    where: {
      id: placement.id,
      workspaceId: placement.workspaceId,
      telegramAdSaleId: placement.telegramAdSaleId,
      managedPostId: placement.managedPostId,
      status: placement.status,
      updatedAt: placement.updatedAt,
    },
    data: {
      status: TelegramAdPlacementStatus.PUBLISHED,
      publishedAt,
      plannedDeleteAt: calculateAdPlacementDeleteAt({
        ...placement,
        publishedAt,
      }),
    },
    include: { paymentAllocations: { include: { payment: true } } },
  });
}

export async function reconcileAdPlacement(
  prisma: Prisma.TransactionClient,
  placement: Omit<AdPublicationPlacement, 'managedPost'> & {
    managedPost: TelegramManagedPost | null;
  },
) {
  const post = placement.managedPost;
  if (
    !post ||
    post.status !== TelegramManagedPostStatus.PUBLISHED ||
    !post.publishedAt ||
    !post.telegramMessageIds.length ||
    post.telegramIdVerificationStatus !== 'VERIFIED'
  ) {
    throw new BadRequestException(
      'Managed post must have a confirmed and Telegram-verified publication to reconcile',
    );
  }
  if (placement.status === 'PUBLISHED') return;
  const result = await prisma.telegramAdSalePlacement.updateMany({
    where: {
      id: placement.id,
      workspaceId: placement.workspaceId,
      telegramAdSaleId: placement.telegramAdSaleId,
      managedPostId: placement.managedPostId,
      updatedAt: placement.updatedAt,
      status: { in: ['DRAFT', 'RESERVED', 'SCHEDULED'] },
    },
    data: {
      status: TelegramAdPlacementStatus.PUBLISHED,
      publishedAt: post.publishedAt,
      plannedDeleteAt: calculateAdPlacementDeleteAt({
        ...placement,
        publishedAt: post.publishedAt,
      }),
      telegramPostId: post.telegramPostId,
    },
  });
  if (result.count !== 1)
    throw new ConflictException(
      'Placement changed during reconciliation. Reload before acting.',
    );
}

export async function recoverVerifiedCheckoutPublication(
  prisma: PrismaService,
  placement: PlacementScheduleSnapshot,
  afterProjection: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  return prisma.$transaction(async (tx) => {
    const verified = await tx.telegramAdSalePlacement.findFirst({
      where: {
        ...placement,
        status: { in: ['RESERVED', 'SCHEDULED', 'PUBLISHED', 'COMPLETED'] },
        managedPost: {
          is: {
            workspaceId: placement.workspaceId,
            telegramChannelId: placement.telegramChannelId,
            status: 'PUBLISHED',
            telegramIdVerificationStatus: 'VERIFIED',
            telegramMessageIds: { isEmpty: false },
            publishedAt: { not: null },
          },
        },
      },
      include: { managedPost: true },
    });
    if (!verified) return false;
    if (verified.status !== 'COMPLETED')
      await reconcileAdPlacement(tx, verified);
    await afterProjection(tx);
    return true;
  });
}
