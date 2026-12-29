import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import type { TelegramManagedPostPublicationService } from '../telegram-channels/telegram-managed-post-publication.service';
import { unconfirmedCancellationClaim } from '../telegram-channels/telegram-managed-post-native-cancellation';
import type { UpdateTelegramAdSaleDto } from './dto';
import { withOwnPosts } from './telegram-ad-sales-own-posts';
import { notOnSale } from './telegram-ad-sales-sold-post';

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
) {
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

type CancellablePost = Parameters<
  TelegramManagedPostPublicationService['cancelScheduledManagedPost']
>[1];

function saleDeleteBlocked(reason: string, action: string) {
  return new ConflictException({
    code: 'TELEGRAM_AD_SALE_DELETE_SCHEDULE_UNRESOLVED',
    message: `${reason} ${action}`,
    reason,
    action,
  });
}

export async function cancelAdSaleNativePosts(
  workspaceId: string,
  placements: Array<{
    managedPost: Omit<CancellablePost, 'telegramChannel'> | null;
    telegramChannel: CancellablePost['telegramChannel'];
  }>,
  publication: Pick<
    TelegramManagedPostPublicationService,
    | 'cancelScheduledManagedPost'
    | 'inspectPastNativeSchedule'
    | 'settleNativeCancellation'
  >,
  now = () => Date.now(),
) {
  const selected = new Map<string, CancellablePost>();
  for (const { managedPost, telegramChannel } of placements) {
    if (managedPost?.telegramScheduledMessageIds.length) {
      selected.set(managedPost.id, { ...managedPost, telegramChannel });
    }
  }
  const isPast = (post: CancellablePost) =>
    !!post.scheduledAt && post.scheduledAt.getTime() <= now();
  const deletedPast = new Set<string>();
  // Reconcile past schedules first, so a blocked deletion cannot
  // leave other future placements already cancelled in Telegram.
  for (const post of selected.values()) {
    if (!isPast(post)) continue;
    const settled = await publication
      .settleNativeCancellation(workspaceId, post.id)
      .catch(() => 'UNKNOWN' as const);
    if (settled === 'REMOVED' || settled === 'DELETED') {
      if (settled === 'DELETED') deletedPast.add(post.id);
      continue;
    }
    let outcome: Awaited<
      ReturnType<typeof publication.inspectPastNativeSchedule>
    >;
    try {
      outcome = await publication.inspectPastNativeSchedule(workspaceId, post);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw saleDeleteBlocked(
        'The scheduled Telegram message could not be verified.',
        'Retry in a minute; if it persists, reconcile the post in the channel schedule.',
      );
    }
    // Once the time has passed, a message missing from the queue was most
    // likely delivered under a new ID and still lives in the channel. Deleting
    // the sale now would orphan it, so wait for the regular reconciliation to
    // record the outcome (published, or missing), which makes deletion safe.
    throw saleDeleteBlocked(
      outcome === 'STILL_SCHEDULED'
        ? 'The Telegram scheduled message is still queued after its scheduled time.'
        : 'The scheduled time has passed and the message is no longer in the Telegram queue; it may already be published.',
      'Wait for the automatic Telegram reconciliation to record the outcome (published or missing), then delete again.',
    );
  }
  const claims = new Map<string, string>();
  for (const post of selected.values()) {
    if (deletedPast.has(post.id)) continue;
    try {
      if (!isPast(post)) {
        const previous = await publication
          .settleNativeCancellation(workspaceId, post.id)
          .catch(() => 'UNKNOWN' as const);
        if (previous === 'DELETED') continue;
      }
      let claim: string | void;
      try {
        claim = await publication.cancelScheduledManagedPost(workspaceId, post);
      } catch (error) {
        const cause = error instanceof Error ? error.cause : undefined;
        const outcome = await publication
          .settleNativeCancellation(
            workspaceId,
            post.id,
            unconfirmedCancellationClaim(error) ??
              unconfirmedCancellationClaim(cause),
          )
          .catch(() => 'UNKNOWN' as const);
        if (outcome === 'DELETED') continue;
        if (outcome !== 'REMOVED') throw error;
        claim = await publication.cancelScheduledManagedPost(workspaceId, post);
      }
      if (claim) claims.set(post.id, claim);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw saleDeleteBlocked(
        'The scheduled Telegram message could not be verified or cancelled.',
        'Retry in a minute; if it persists, reconcile the post in the channel schedule.',
      );
    }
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
  },
) {
  const { workspaceId, saleId } = input;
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
  // A post can move to another channel while Telegram is asked: it left the sale.
  const linked = input.managedPostIds.length
    ? await tx.telegramAdSalePlacement.findMany({
        where: {
          workspaceId,
          telegramAdSaleId: saleId,
          managedPostId: { in: [...new Set(input.managedPostIds)] },
        },
        select: {
          workspaceId: true,
          telegramChannelId: true,
          managedPostId: true,
          managedPost: {
            select: { workspaceId: true, telegramChannelId: true },
          },
        },
      })
    : [];
  const managedPostIds = linked.flatMap(
    (placement) => withOwnPosts(placement).managedPostId ?? [],
  );
  await tx.telegramAdSale.delete({ where: { id: saleId, workspaceId } });
  // Only now the posts: everybody locks the placements before their posts.
  for (const [id, claim] of input.cancellationClaims ?? []) {
    await tx.telegramManagedPost.update({
      where: { id, workspaceId, deliveryClaimOwner: claim },
      data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
    });
  }
  if (transactionIds.length) {
    await tx.transaction.deleteMany({
      where: {
        workspaceId,
        id: { in: [...new Set(transactionIds)] },
      },
    });
  }
  if (managedPostIds.length) {
    await tx.telegramManagedPost.deleteMany({
      where: {
        workspaceId,
        id: { in: [...new Set(managedPostIds)] },
        ...notOnSale(),
      },
    });
  }
  if (input.telegramPostIds.length) {
    await tx.telegramPost.deleteMany({
      where: {
        workspaceId,
        id: { in: [...new Set(input.telegramPostIds)] },
        ...notOnSale(),
      },
    });
  }
}
