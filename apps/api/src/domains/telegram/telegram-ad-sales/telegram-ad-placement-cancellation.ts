import { randomUUID } from 'node:crypto';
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
import { isCommitConflict } from '../../../prisma/commit-conflict';
import { unconfirmedCancellationClaim } from '../telegram-channels/telegram-managed-post-native-cancellation';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

type Operations = Pick<
  TelegramAdSalesOperations,
  | 'appendPlacementFinancials'
  | 'invalidateAvailabilityCache'
  | 'mapPlacement'
  | 'prisma'
  | 'telegramManagedPostMoveService'
  | 'telegramManagedPostPublicationService'
  | 'workspace'
>;

/** Longer than Telegram may take to answer; after it a cancellation has nobody behind it. */
const takeOverAfterMs = 5 * 60_000;

const changedMeanwhile = () =>
  new ConflictException(
    'The placement or its post changed while it was being cancelled. Reload and try again.',
  );
/** The post may be off already, so the placement can neither be cancelled nor shown as ready. */
class CancellationUnfinished extends ConflictException {
  constructor() {
    super(
      'It is not confirmed that the scheduled post was removed, so the placement is not cancelled yet and its ad may not go out. Cancel it again in a few minutes to finish.',
    );
  }
}
/** A lost race: a serialization failure, a second claim, or a row that no longer matches. */
const isLostRace = (error: unknown) =>
  isCommitConflict(error) ||
  (error instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2002', 'P2025', 'P2034'].includes(error.code));
const serializable = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
};

/**
 * Cancels one placement together with its waiting post.
 *
 * The transaction that proves nobody paid for the placement also marks its cancellation as running:
 * from then on a payment for it and a new link to its post are refused, while its status stays as it
 * was. Then the post is taken off, and only then the placement becomes cancelled. A process that dies
 * in between leaves a placement whose ad still goes out, never a cancelled one with a live post.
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
  const claim = await startCancellation(prisma, where);
  try {
    if (claim.postToDelete)
      await takePostOff(operations, userId, workspaceId, {
        channelId: claim.telegramChannelId,
        postId: claim.postToDelete,
      });
    const cancelled = await finishCancellation(prisma, where, claim);
    operations.invalidateAvailabilityCache(workspaceId);
    return operations.mapPlacement(
      operations.appendPlacementFinancials(cancelled),
    ) as unknown;
  } catch (error) {
    await endCancellation(prisma, placementId, claim.owner, error);
    throw error;
  }
}

type Claim = Awaited<ReturnType<typeof startCancellation>>;

async function startCancellation(
  prisma: Operations['prisma'],
  where: { id: string; workspaceId: string; telegramAdSaleId: string },
) {
  const run = async (tx: Prisma.TransactionClient) => {
    const placement = await tx.telegramAdSalePlacement.findFirst({
      where,
      select: {
        status: true,
        publishedAt: true,
        managedPostId: true,
        telegramChannelId: true,
        cancellation: { select: { retryAfter: true } },
        paymentAllocations: {
          where: {
            payment: { status: { not: TelegramAdSalePaymentStatus.VOIDED } },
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
    if (
      placement.cancellation &&
      placement.cancellation.retryAfter > new Date()
    )
      throw new ConflictException(
        'This placement is already being cancelled. Reload the deal in a few minutes.',
      );
    const { managedPostId } = placement;
    // The post of another placement that still stands stays: only this link goes.
    const keptFor =
      managedPostId &&
      (await tx.telegramAdSalePlacement.findFirst({
        where: {
          id: { not: where.id },
          workspaceId: where.workspaceId,
          managedPostId,
          status: { not: TelegramAdPlacementStatus.CANCELLED },
          cancellation: { is: null },
        },
        select: { id: true },
      }));
    const claim = {
      owner: randomUUID(),
      retryAfter: new Date(Date.now() + takeOverAfterMs),
    };
    await tx.telegramAdPlacementCancellation.upsert({
      where: { placementId: where.id },
      create: { placementId: where.id, ...claim },
      update: claim,
    });
    return {
      owner: claim.owner,
      status: placement.status,
      managedPostId,
      postToDelete: keptFor ? null : managedPostId,
      telegramChannelId: placement.telegramChannelId,
    };
  };
  return prisma.$transaction(run, serializable).catch((error: unknown) => {
    throw isLostRace(error) ? changedMeanwhile() : error;
  });
}

async function takePostOff(
  operations: Operations,
  userId: string,
  workspaceId: string,
  post: { channelId: string; postId: string },
) {
  for (const lastTry of [false, true]) {
    try {
      await operations.telegramManagedPostMoveService.deleteManagedPost(
        userId,
        post.channelId,
        post.postId,
        { onlyUnpublished: true },
      );
      return;
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      const outcome = await operations.telegramManagedPostPublicationService
        .settleNativeCancellation(
          workspaceId,
          post.postId,
          unconfirmedCancellationClaim(cause ?? error),
        )
        .catch(() => 'UNKNOWN' as const);
      if (outcome === 'DELETED') return;
      if (outcome === 'STANDS')
        throw isLostRace(error) ? changedMeanwhile() : error;
      if (outcome === 'UNKNOWN' || lastTry) throw new CancellationUnfinished();
      // Telegram let the message go, only the local post is left: delete it once more.
    }
  }
}

/** Nothing but the state the cancellation started from may become cancelled. */
async function finishCancellation(
  prisma: Operations['prisma'],
  where: { id: string; workspaceId: string; telegramAdSaleId: string },
  { owner, status, managedPostId }: Claim,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const { count } = await tx.telegramAdSalePlacement.updateMany({
        where: {
          ...where,
          status,
          publishedAt: null,
          // Deleting the post already cleared the link.
          OR: [{ managedPostId: null }, { managedPostId }],
          cancellation: { is: { owner } },
        },
        data: {
          status: TelegramAdPlacementStatus.CANCELLED,
          managedPostId: null,
          scheduledManagedAt: null,
        },
      });
      if (count !== 1) throw changedMeanwhile();
      await tx.telegramAdPlacementCancellation.delete({
        where: { placementId: where.id, owner },
      });
      return tx.telegramAdSalePlacement.findUniqueOrThrow({
        where,
        include: { paymentAllocations: { include: { payment: true } } },
      });
    });
  } catch (error) {
    if (error instanceof ConflictException) throw error;
    throw new CancellationUnfinished();
  }
}

/** Lifts the mark, or leaves it for the next attempt when the post's fate is not known. */
async function endCancellation(
  prisma: Operations['prisma'],
  placementId: string,
  owner: string,
  reason: unknown,
) {
  const mine = { placementId, owner };
  try {
    if (reason instanceof CancellationUnfinished)
      await prisma.telegramAdPlacementCancellation.updateMany({
        where: mine,
        data: { retryAfter: new Date() },
      });
    else
      await prisma.telegramAdPlacementCancellation.deleteMany({ where: mine });
  } catch {
    const message = reason instanceof Error ? reason.message : 'Unknown error';
    throw new ConflictException(
      `The placement was not cancelled: ${message} It still counts as being cancelled and takes no payments; cancel it again in 5 minutes.`,
    );
  }
}

/**
 * Refuses to give a placement a post whose removal is running. Call it in the Serializable
 * transaction that writes the link.
 */
export async function assertPostNotBeingCancelled(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  managedPostId: string,
) {
  const removal = await tx.telegramAdSalePlacement.findFirst({
    where: { workspaceId, managedPostId, cancellation: { isNot: null } },
    select: { id: true },
  });
  if (removal)
    throw new ConflictException(
      'This post is being removed with a cancelled placement. Choose another post.',
    );
}

/** The write of a link or schedule that must not bring a cancelled placement back. */
export function rethrowPlacementCancelled(error: unknown): never {
  throw isLostRace(error)
    ? new ConflictException(
        'The placement was cancelled or changed meanwhile. Reload the deal and try again.',
      )
    : error;
}

const notCancelled = {
  status: { not: TelegramAdPlacementStatus.CANCELLED },
} satisfies Prisma.TelegramAdSalePlacementWhereInput;

/** Gives the placement a post, unless either is being or was cancelled since they were read. */
export async function linkPlacementPost(
  prisma: Operations['prisma'],
  target: {
    workspaceId: string;
    placementId: string;
    linkable?: Prisma.TelegramAdSalePlacementWhereInput;
  },
  data: Prisma.TelegramAdSalePlacementUncheckedUpdateInput,
) {
  const { workspaceId, placementId, linkable = notCancelled } = target;
  return prisma
    .$transaction(async (tx) => {
      if (typeof data.managedPostId === 'string')
        await assertPostNotBeingCancelled(tx, workspaceId, data.managedPostId);
      return tx.telegramAdSalePlacement.update({
        where: { ...linkable, id: placementId },
        data,
      });
    }, serializable)
    .catch(rethrowPlacementCancelled);
}
