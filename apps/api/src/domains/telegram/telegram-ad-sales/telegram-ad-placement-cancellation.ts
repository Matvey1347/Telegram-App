import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSalePaymentStatus,
} from '@prisma/client';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

type Operations = Pick<
  TelegramAdSalesOperations,
  | 'appendPlacementFinancials'
  | 'invalidateAvailabilityCache'
  | 'mapPlacement'
  | 'prisma'
  | 'telegramManagedPostMoveService'
  | 'workspace'
>;

const changedMeanwhile = () =>
  new ConflictException(
    'The placement or its post changed while it was being cancelled. Reload and try again.',
  );
/** A lost race: a serialization failure, or a row that no longer matches. */
const isLostRace = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  ['P2025', 'P2034'].includes(error.code);

/**
 * Cancels one placement together with its waiting post.
 *
 * The placement is given up first, in the transaction that proves nobody paid for it: a payment
 * recorded at the same moment either refuses the cancellation while the post is still there, or
 * comes after it. Only then the post leaves Telegram, and only an unpublished one. When it cannot,
 * the placement gets its state back. A process that dies in between leaves a cancelled placement
 * with its post, which cancelling again (or deleting the deal's publications) finishes.
 */
export async function cancelPlacement(
  operations: Operations,
  userId: string,
  saleId: string,
  placementId: string,
) {
  const { prisma } = operations;
  const workspaceId = await operations.workspace(userId);
  const where = { id: placementId, workspaceId, telegramAdSaleId: saleId };
  const claimed = await claimUnpaidPlacement(prisma, where);
  if (claimed.managedPostId) {
    try {
      await operations.telegramManagedPostMoveService.deleteManagedPost(
        userId,
        claimed.telegramChannelId,
        claimed.managedPostId,
        { onlyUnpublished: true },
      );
    } catch (error) {
      await prisma.telegramAdSalePlacement.updateMany({
        where: {
          ...where,
          status: TelegramAdPlacementStatus.CANCELLED,
          updatedAt: claimed.updatedAt,
        },
        data: { status: claimed.previousStatus },
      });
      throw isLostRace(error) ? changedMeanwhile() : error;
    }
  }
  const cancelled = await prisma.telegramAdSalePlacement.update({
    where,
    data: { managedPostId: null, scheduledManagedAt: null },
    include: { paymentAllocations: { include: { payment: true } } },
  });
  operations.invalidateAvailabilityCache(workspaceId);
  return operations.mapPlacement(
    operations.appendPlacementFinancials(cancelled),
  ) as unknown;
}

async function claimUnpaidPlacement(
  prisma: Operations['prisma'],
  where: { id: string; workspaceId: string; telegramAdSaleId: string },
) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const placement = await tx.telegramAdSalePlacement.findFirst({
          where,
          select: {
            status: true,
            publishedAt: true,
            managedPostId: true,
            telegramChannelId: true,
            paymentAllocations: {
              where: {
                payment: {
                  status: { not: TelegramAdSalePaymentStatus.VOIDED },
                },
              },
              select: { id: true },
              take: 1,
            },
          },
        });
        if (!placement) {
          throw new NotFoundException('Telegram ad sale placement not found');
        }
        const published: TelegramAdPlacementStatus[] = [
          TelegramAdPlacementStatus.PUBLISHED,
          TelegramAdPlacementStatus.COMPLETED,
        ];
        if (published.includes(placement.status) || placement.publishedAt) {
          throw new BadRequestException(
            'Published placement requires a separate completion/deletion flow',
          );
        }
        if (placement.paymentAllocations.length) {
          throw new BadRequestException(
            'Paid placement cannot be cancelled without payment reversal',
          );
        }
        const { updatedAt } = await tx.telegramAdSalePlacement.update({
          where: {
            ...where,
            status: placement.status,
            managedPostId: placement.managedPostId,
          },
          data: { status: TelegramAdPlacementStatus.CANCELLED },
          select: { updatedAt: true },
        });
        return {
          previousStatus: placement.status,
          managedPostId: placement.managedPostId,
          telegramChannelId: placement.telegramChannelId,
          updatedAt,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    throw isLostRace(error) ? changedMeanwhile() : error;
  }
}
