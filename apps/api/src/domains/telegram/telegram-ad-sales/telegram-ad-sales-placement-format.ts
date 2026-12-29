import {
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  type Prisma,
  type TelegramAdSalePlacement,
  TelegramAdPlacementStatus,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  AD_FORMAT_SAVED_TIME_KEPT,
  type AdFormatChoice,
} from '@telegram-system/shared';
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

/** Nothing of the ad is out yet, so its terms and its post can still change. */
export const isUnpublishedPlacement = (
  placement: Pick<
    TelegramAdSalePlacement,
    'status' | 'publishedAt' | 'telegramPostId' | 'deletedAt'
  >,
) =>
  !placement.publishedAt &&
  !placement.telegramPostId &&
  !placement.deletedAt &&
  UNPUBLISHED_STATUSES.includes(placement.status);

const published = () =>
  new ConflictException(
    'This can only be changed before the ad is published. Reload the deal.',
  );

/** The format, or the new post, is already saved when Telegram refuses the new time, and the person has to know both. */
export function savedTimeKept(
  error: unknown,
  placementId: string,
  formatSaved: boolean,
) {
  const reason = error instanceof Error ? error.message : 'unknown error';
  return new HttpException(
    {
      ...(formatSaved ? { code: AD_FORMAT_SAVED_TIME_KEPT } : {}),
      message: `${formatSaved ? 'The new format is saved' : 'The new post is linked'}, but the publication time stays as it was: ${reason}`,
      params: { reason, placementId },
    },
    error instanceof HttpException ? error.getStatus() : 502,
  );
}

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

type PlacementFormat = {
  telegramAdProductId: string | null;
  topDurationMinutesSnapshot: number | null;
  /** Missing when only the time on top changes: the sold feed and removal stay. */
  feedDurationHoursSnapshot?: number | null;
  deleteAfterHoursSnapshot?: number | null;
  isPermanentSnapshot?: boolean;
};

/** What an edit asks for; undefined when it leaves the sold terms as they are. */
async function requestedFormat(
  prisma: Pick<PrismaService, 'telegramAdProduct'>,
  placement: TelegramAdSalePlacement,
  dto: { telegramAdProductId?: string | null } & AdFormatChoice,
): Promise<PlacementFormat | undefined> {
  const productId =
    dto.telegramAdProductId === undefined
      ? placement.telegramAdProductId
      : dto.telegramAdProductId || null;
  const sameProduct = productId === placement.telegramAdProductId;
  const namesFeed =
    dto.feedDurationHours !== undefined || dto.isPermanent != null;
  if (sameProduct && (productId || !namesFeed)) {
    // The price list may have changed since the sale: only the top moves.
    return dto.topDurationMinutes == null ||
      dto.topDurationMinutes === placement.topDurationMinutesSnapshot
      ? undefined
      : {
          telegramAdProductId: productId,
          topDurationMinutesSnapshot: dto.topDurationMinutes,
        };
  }
  if (!productId) {
    // A named feed replaces the old one as a whole, "no auto-delete" included;
    // `feedDurationHours: null` alone clears the format.
    const cleared = dto.feedDurationHours == null && dto.isPermanent !== true;
    const terms = soldAdSalesTerms(null, {
      ...dto,
      topDurationMinutes:
        dto.topDurationMinutes ??
        (sameProduct && !cleared ? placement.topDurationMinutesSnapshot : null),
    });
    return sameProduct &&
      terms.topDurationMinutesSnapshot ===
        placement.topDurationMinutesSnapshot &&
      terms.feedDurationHoursSnapshot === placement.feedDurationHoursSnapshot &&
      terms.isPermanentSnapshot === placement.isPermanentSnapshot
      ? undefined
      : { telegramAdProductId: null, ...terms };
  }
  const product = await prisma.telegramAdProduct.findFirst({
    where: {
      id: productId,
      workspaceId: placement.workspaceId,
      telegramChannelId: placement.telegramChannelId,
      isActive: true,
    },
  });
  if (!product) throw new NotFoundException('Telegram ad product not found');
  return {
    telegramAdProductId: product.id,
    ...soldAdSalesTerms(currentAdSalesProduct(product), dto),
  };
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
  const format = await requestedFormat(prisma, placement, dto);
  if (format && !isUnpublishedPlacement(placement)) throw published();
  return format;
}

/** Posts an edit links must be posts of the placement's own channel. Returns the managed post that replaces the current one. */
export async function assertOwnPosts(
  prisma: Pick<PrismaService, 'telegramManagedPost' | 'telegramPost'>,
  placement: Pick<
    TelegramAdSalePlacement,
    'workspaceId' | 'telegramChannelId' | 'managedPostId' | 'telegramPostId'
  >,
  dto: { managedPostId?: string | null; telegramPostId?: string | null },
) {
  const own = (id: string) => ({
    where: {
      id,
      workspaceId: placement.workspaceId,
      telegramChannelId: placement.telegramChannelId,
    },
  });
  const replacement =
    dto.managedPostId && dto.managedPostId !== placement.managedPostId
      ? await prisma.telegramManagedPost.findFirst({
          ...own(dto.managedPostId),
          select: { id: true, status: true, scheduledAt: true },
        })
      : undefined;
  if (replacement === null)
    throw new NotFoundException('Managed post not found');
  if (
    dto.telegramPostId &&
    dto.telegramPostId !== placement.telegramPostId &&
    !(await prisma.telegramPost.findFirst({
      ...own(dto.telegramPostId),
      select: { id: true },
    }))
  )
    throw new NotFoundException('Telegram post not found');
  return replacement;
}

const SOLD_TERMS = [
  'telegramAdProductId',
  'topDurationMinutesSnapshot',
  'feedDurationHoursSnapshot',
  'deleteAfterHoursSnapshot',
  'isPermanentSnapshot',
] as const;

/**
 * Call inside the transaction that saves the new terms or another post: what
 * the edit was worked out from is checked under the same locks it is saved
 * under. The managed post has its own removal time, so it changes together with
 * the deal, and a post that replaces another takes the sold one; the post it
 * replaces only has to be free. Nothing here
 * waits for a publication or holds it: a row that is being written, or a post
 * that is being sent, refuses the edit instead. "updatedAt" of the post stays,
 * because schedules and sends use it to detect that the post itself changed.
 */
export async function moveManagedPostToFormat(
  tx: Prisma.TransactionClient,
  /** The placement as the edit read it: `format` was worked out from these terms. */
  placement: Pick<
    TelegramAdSalePlacement,
    | 'id'
    | 'managedPostId'
    | 'workspaceId'
    | 'telegramChannelId'
    | 'updatedAt'
    | (typeof SOLD_TERMS)[number]
  >,
  format: Pick<
    PlacementFormat,
    'deleteAfterHoursSnapshot' | 'isPermanentSnapshot'
  > = {},
  /** The post the placement has after the edit. */
  managedPostId: string | null = placement.managedPostId,
) {
  const [current] = await tx.$queryRaw<(typeof placement)[]>`
    SELECT "updatedAt", "telegramAdProductId", "topDurationMinutesSnapshot",
      "feedDurationHoursSnapshot", "deleteAfterHoursSnapshot", "isPermanentSnapshot"
    FROM "TelegramAdSalePlacement"
    WHERE "id" = ${placement.id}
      AND "managedPostId" IS NOT DISTINCT FROM ${placement.managedPostId}
      AND "status"::text = ANY(${UNPUBLISHED_STATUSES as string[]})
      AND "publishedAt" IS NULL AND "telegramPostId" IS NULL AND "deletedAt" IS NULL
    FOR NO KEY UPDATE SKIP LOCKED`;
  if (!current) throw published();
  if (
    current.updatedAt.getTime() !== placement.updatedAt.getTime() ||
    SOLD_TERMS.some((term) => current[term] !== placement[term])
  )
    throw new ConflictException(
      'Ad sale data changed since it was opened. Reload the deal and retry.',
    );
  const postIds = [...new Set([placement.managedPostId, managedPostId])].filter(
    (id) => id !== null,
  );
  if (!postIds.length) return;
  // A change of the top alone keeps the removal time, but is refused all the same once the post is on its way.
  const changesRemoval = 'deleteAfterHoursSnapshot' in format;
  const sold = changesRemoval ? format : placement;
  // Without a sold removal time there is nothing to give to another post.
  const movesRemoval =
    changesRemoval ||
    (managedPostId !== placement.managedPostId &&
      (placement.isPermanentSnapshot ||
        placement.deleteAfterHoursSnapshot !== null));
  const hours = managedPostDeleteAfterHours({
    deleteAfterHours: sold.deleteAfterHoursSnapshot ?? null,
    isPermanent: sold.isPermanentSnapshot === true,
  });
  const free = await tx.$executeRaw`
    WITH free AS (
      SELECT post."id" FROM "TelegramManagedPost" AS post
      WHERE post."id" = ANY(${postIds})
        AND post."workspaceId" = ${placement.workspaceId}
        AND post."telegramChannelId" = ${placement.telegramChannelId}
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
    SET "deleteAfterHours" = CASE WHEN ${movesRemoval}::boolean AND post."id" = ${managedPostId}
      THEN ${hours}::int ELSE post."deleteAfterHours" END
    FROM free WHERE post."id" = free."id"`;
  // Rolls the whole edit back when any of the posts is on its way.
  if (free !== postIds.length) throw published();
}
