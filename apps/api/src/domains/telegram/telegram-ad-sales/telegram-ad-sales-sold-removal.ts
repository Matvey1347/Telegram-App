import { ConflictException } from '@nestjs/common';
import type { Prisma, TelegramAdSalePlacement } from '@prisma/client';

type SoldPlacement = Pick<
  TelegramAdSalePlacement,
  | 'workspaceId'
  | 'telegramChannelId'
  | 'managedPostId'
  | 'telegramPostId'
  | 'status'
  | 'deletedAt'
  | 'deleteAfterHoursSnapshot'
  | 'isPermanentSnapshot'
>;

/**
 * A managed post has a removal time of its own and is removed by it, whatever
 * the deal says. Call this in the transaction that links a post to a placement
 * or changes the sold format: the linked post then takes the sold removal time.
 *
 * A placement without a sold removal time leaves the post as it is. Nothing here
 * waits for a publication or holds it: a post that is being sent, or a row that
 * is being written, refuses the change. `updatedAt` stays, because schedules and
 * sends use it to see that the post itself changed.
 */
export async function moveSoldRemovalToPost(
  tx: Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>,
  placement: SoldPlacement,
) {
  const { workspaceId, telegramChannelId, managedPostId, telegramPostId } =
    placement;
  const sold = placement.isPermanentSnapshot
    ? null
    : placement.deleteAfterHoursSnapshot;
  if (
    (!managedPostId && !telegramPostId) ||
    (!placement.isPermanentSnapshot && sold === null) ||
    placement.deletedAt ||
    placement.status === 'CANCELLED'
  )
    return;
  // A post supports 24, 48 and 72 hours. Any other time is kept by the placement.
  const hours = [24, 48, 72].find((supported) => supported === sold) ?? null;
  const posts = await tx.$queryRaw<{ id: string }[]>`
    SELECT post."id" FROM "TelegramManagedPost" AS post
    WHERE post."workspaceId" = ${workspaceId}
      AND post."telegramChannelId" = ${telegramChannelId}
      AND post."deleteAfterHours" IS DISTINCT FROM ${hours}::int
      AND post."telegramRemoteStatus" <> 'AUTO_DELETED'
      AND (post."id" = ${managedPostId} OR EXISTS (
        SELECT 1 FROM "TelegramPost" AS message
        WHERE message."id" = ${telegramPostId}
          AND message."telegramChannelId" = post."telegramChannelId"
          AND (post."telegramPostId" = message."id"
            OR message."telegramMessageId" = ANY(post."telegramMessageIds"))
      ))`;
  if (!posts.length) return;
  // The revision makes a check of the native schedule that read the old removal
  // time write nothing; its next pass reads the new one.
  const moved = await tx.$executeRaw`
    WITH free AS (
      SELECT post."id" FROM "TelegramManagedPost" AS post
      WHERE post."id" = ANY(${posts.map(({ id }) => id)})
        AND (post."status" = 'PUBLISHED' OR (
          post."status" IN ('DRAFT', 'SCHEDULED', 'FAILED')
          AND (post."deliveryClaimOwner" IS NULL
            OR post."deliveryClaimExpiresAt" <= (now() AT TIME ZONE 'UTC'))
          AND NOT EXISTS (
            SELECT 1 FROM "TelegramManagedPostSendOperation" AS operation
            WHERE operation."postId" = post."id"
              AND operation."status" IN ('STARTED', 'UNKNOWN')
          )
        ))
      FOR NO KEY UPDATE OF post SKIP LOCKED
    )
    UPDATE "TelegramManagedPost" AS post
    SET "deleteAfterHours" = ${hours}::int,
      "deleteAt" = CASE WHEN post."status" = 'PUBLISHED'
        THEN post."publishedAt" + ${hours}::int * interval '1 hour' END,
      "scheduleIntentRevision" = post."scheduleIntentRevision"
        + CASE WHEN post."status" = 'SCHEDULED' THEN 1 ELSE 0 END
    FROM free WHERE post."id" = free."id"`;
  if (moved !== posts.length)
    throw new ConflictException(
      'The post is being published right now, or its delivery is not confirmed yet. Try again later.',
    );
}
