import { BadRequestException } from '@nestjs/common';
import {
  Prisma,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import type { TelegramManagedPostPublicationService } from '../telegram-channels/telegram-managed-post-publication.service';
import type { UpdateTelegramAdSaleDto } from './dto';

import { assertSaleDraftSchedulesIdle } from './telegram-ad-sale-placement-draft-schedule-guard';

export function isDedicatedSaleCancellation(dto: UpdateTelegramAdSaleDto) {
  if (dto.status !== TelegramAdSaleStatus.CANCELLED) return false;
  if (Object.keys(dto).some((key) => key !== 'status')) {
    throw new BadRequestException(
      'Sale cancellation cannot be combined with other updates',
    );
  }
  return true;
}

export function assertNoActiveSalePayments(
  payments: Array<{ status: TelegramAdSalePaymentStatus }>,
) {
  if (
    payments.some(
      (payment) => payment.status !== TelegramAdSalePaymentStatus.VOIDED,
    )
  ) {
    throw new BadRequestException(
      'Cannot cancel paid sale without voiding payments',
    );
  }
}

export async function cancelAdSaleRecords(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
  include: Prisma.TelegramAdSaleInclude,
  expectedSaleUpdatedAt: Date,
) {
  await assertSaleDraftSchedulesIdle(
    tx,
    workspaceId,
    saleId,
    true,
    expectedSaleUpdatedAt,
  );
  const activePayments = await tx.telegramAdSalePayment.count({
    where: {
      workspaceId,
      telegramAdSaleId: saleId,
      status: TelegramAdSalePaymentStatus.ACTIVE,
    },
  });
  if (activePayments > 0) {
    throw new BadRequestException(
      'Cannot cancel paid sale without voiding payments',
    );
  }
  await tx.telegramAdSale.update({
    where: { id: saleId, workspaceId },
    data: { status: 'CANCELLED' },
  });
  await tx.telegramAdSalePlacement.updateMany({
    where: {
      workspaceId,
      telegramAdSaleId: saleId,
      status: { not: 'COMPLETED' },
    },
    data: { status: 'CANCELLED' },
  });
  return tx.telegramAdSale.findUniqueOrThrow({
    where: { id: saleId },
    include,
  });
}

type CancellablePost = Parameters<TelegramManagedPostPublicationService['cancelScheduledManagedPost']>[1];

export async function cancelAdSaleNativePosts(
  workspaceId: string,
  placements: Array<{
    managedPost: Omit<CancellablePost, 'telegramChannel'> | null;
    telegramChannel: CancellablePost['telegramChannel'];
  }>,
  publication: Pick<TelegramManagedPostPublicationService, 'cancelScheduledManagedPost'>,
) {
  const selected = new Map<string, CancellablePost>();
  for (const { managedPost, telegramChannel } of placements) {
    if (managedPost?.telegramScheduledMessageIds.length) {
      selected.set(managedPost.id, { ...managedPost, telegramChannel });
    }
  }
  const claims = new Map<string, string>();
  for (const post of selected.values()) {
    const claim = await publication.cancelScheduledManagedPost(workspaceId, post);
    if (claim) claims.set(post.id, claim);
  }
  return claims;
}

export async function deleteAdSaleRecords(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    saleId: string;
    managedPostIds: string[];
    telegramPostIds: string[];
    cancellationClaims?: Map<string, string>;
    expectedSaleUpdatedAt?: Date;
  },
) {
  const { workspaceId, saleId } = input;
  await assertSaleDraftSchedulesIdle(
    tx,
    workspaceId,
    saleId,
    true,
    input.expectedSaleUpdatedAt,
  );
  for (const [id, claim] of input.cancellationClaims ?? []) {
    await tx.telegramManagedPost.update({
      where: { id, workspaceId, deliveryClaimOwner: claim },
      data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
    });
  }
  // Read the linked receipts/reversals inside the final Serializable transaction.
  // A payment created while Telegram cancellation was in flight must not leave
  // an unlinked monetary receipt when the sale is cascade-deleted.
  const payments = await tx.telegramAdSalePayment.findMany({
    where: { workspaceId, telegramAdSaleId: saleId },
    select: { transactionId: true, reversalTransactionId: true },
  });
  const transactionIds = payments.flatMap((payment) =>
    [payment.transactionId, payment.reversalTransactionId].filter(
      (id): id is string => id !== null,
    ),
  );
  await tx.telegramAdSale.delete({ where: { id: saleId, workspaceId } });
  if (transactionIds.length) {
    await tx.transaction.deleteMany({
      where: {
        workspaceId,
        id: { in: [...new Set(transactionIds)] },
      },
    });
  }
  if (input.managedPostIds.length) {
    await tx.telegramManagedPost.deleteMany({
      where: { workspaceId, id: { in: [...new Set(input.managedPostIds)] } },
    });
  }
  if (input.telegramPostIds.length) {
    await tx.telegramPost.deleteMany({
      where: { workspaceId, id: { in: [...new Set(input.telegramPostIds)] } },
    });
  }
}
