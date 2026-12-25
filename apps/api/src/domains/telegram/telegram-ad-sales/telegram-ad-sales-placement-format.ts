import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  type Prisma,
  type TelegramAdSalePlacement,
  TelegramAdPlacementStatus,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AdFormatChoice } from '@telegram-system/shared';
import {
  currentAdSalesProduct,
  soldAdSalesTerms,
} from './telegram-ad-sales-format-aliases';

const UNPUBLISHED_STATUSES: TelegramAdPlacementStatus[] = [
  TelegramAdPlacementStatus.DRAFT,
  TelegramAdPlacementStatus.RESERVED,
  TelegramAdPlacementStatus.SCHEDULED,
  TelegramAdPlacementStatus.MISSED,
];

const published = () =>
  new ConflictException(
    'The format can only be changed before the ad is published. Reload the deal.',
  );

/** Removal time of the managed post itself: it only supports 24, 48 and 72 hours. */
export function managedPostDeleteAfterHours(terms: {
  deleteAfterHours: number | null;
  isPermanent: boolean;
}) {
  return terms.isPermanent
    ? null
    : (([24, 48, 72] as const).find(
        (hours) => hours === terms.deleteAfterHours,
      ) ?? null);
}

/**
 * The new terms of a placement when an edit chooses another format, otherwise
 * undefined. Sending the same format again is not a new sale: the deal keeps
 * the hours, the deletion time and "no auto-delete" it was sold with.
 */
export async function chosenPlacementFormat(
  prisma: Pick<PrismaService, 'telegramAdProduct'>,
  placement: TelegramAdSalePlacement,
  dto: { telegramAdProductId?: string | null } & AdFormatChoice,
) {
  const productId =
    dto.telegramAdProductId === undefined
      ? placement.telegramAdProductId
      : dto.telegramAdProductId || null;
  const sameFormat = productId === placement.telegramAdProductId;
  const sameTop =
    dto.topDurationMinutes == null ||
    dto.topDurationMinutes === placement.topDurationMinutesSnapshot;
  // A deal without a format of the channel carries its own feed: an edit that
  // names none keeps it.
  const choice: AdFormatChoice =
    productId || !sameFormat
      ? dto
      : {
          topDurationMinutes:
            dto.topDurationMinutes ?? placement.topDurationMinutesSnapshot,
          isPermanent: dto.isPermanent ?? placement.isPermanentSnapshot,
          feedDurationHours:
            dto.feedDurationHours ??
            (dto.isPermanent == null
              ? placement.feedDurationHoursSnapshot
              : null),
        };
  if (sameFormat && sameTop && productId) return undefined;
  const stored = productId
    ? await prisma.telegramAdProduct.findFirst({
        where: {
          id: productId,
          workspaceId: placement.workspaceId,
          telegramChannelId: placement.telegramChannelId,
          // A format that is off sale can still be the deal's own one.
          ...(sameFormat ? {} : { isActive: true }),
        },
      })
    : null;
  if (productId && !stored)
    throw new NotFoundException('Telegram ad product not found');
  const terms = soldAdSalesTerms(
    stored && currentAdSalesProduct(stored),
    choice,
  );
  if (
    sameFormat &&
    terms.topDurationMinutesSnapshot === placement.topDurationMinutesSnapshot &&
    terms.feedDurationHoursSnapshot === placement.feedDurationHoursSnapshot &&
    terms.isPermanentSnapshot === placement.isPermanentSnapshot
  )
    return undefined;
  if (
    placement.publishedAt ||
    placement.telegramPostId ||
    placement.deletedAt ||
    !UNPUBLISHED_STATUSES.includes(placement.status)
  )
    throw published();
  return { telegramAdProductId: stored?.id ?? null, ...terms };
}

/**
 * Call inside the transaction that saves the new terms. The managed post has
 * its own removal time, so it changes together with the deal. Nothing here
 * waits for a publication or holds it: a row that is being written, or a post
 * that is being sent, refuses the edit instead. "updatedAt" of the post stays,
 * because schedules and sends use it to detect that the post itself changed.
 */
export async function moveManagedPostToFormat(
  tx: Prisma.TransactionClient,
  placement: Pick<TelegramAdSalePlacement, 'id' | 'managedPostId'>,
  format: {
    deleteAfterHoursSnapshot: number | null;
    isPermanentSnapshot: boolean;
  },
) {
  const free = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "TelegramAdSalePlacement"
    WHERE "id" = ${placement.id}
      AND "managedPostId" IS NOT DISTINCT FROM ${placement.managedPostId}
      AND "status"::text = ANY(${UNPUBLISHED_STATUSES as string[]})
      AND "publishedAt" IS NULL AND "telegramPostId" IS NULL AND "deletedAt" IS NULL
    FOR NO KEY UPDATE SKIP LOCKED`;
  if (!free.length) throw published();
  if (!placement.managedPostId) return;
  const hours = managedPostDeleteAfterHours({
    deleteAfterHours: format.deleteAfterHoursSnapshot,
    isPermanent: format.isPermanentSnapshot,
  });
  const changed = await tx.$executeRaw`
    WITH free AS (
      SELECT post."id" FROM "TelegramManagedPost" AS post
      WHERE post."id" = ${placement.managedPostId}
        AND post."status" IN ('DRAFT', 'SCHEDULED', 'FAILED')
        AND post."telegramRemoteStatus" <> 'PUBLISHED'
        AND post."publishedAt" IS NULL AND post."telegramPostId" IS NULL
        AND cardinality(post."telegramMessageIds") = 0
        AND (post."deliveryClaimOwner" IS NULL
          OR post."deliveryClaimExpiresAt" <= (now() AT TIME ZONE 'UTC'))
        AND NOT EXISTS (
          SELECT 1 FROM "TelegramManagedPostSendOperation" AS operation
          WHERE operation."postId" = post."id"
            AND operation."status" IN ('STARTED', 'ACKED', 'UNKNOWN')
        )
      FOR NO KEY UPDATE OF post SKIP LOCKED
    )
    UPDATE "TelegramManagedPost" AS post
    SET "deleteAfterHours" = ${hours}::int
    FROM free WHERE post."id" = free."id"`;
  if (!changed) throw published();
}
