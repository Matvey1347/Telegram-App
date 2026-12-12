import { Prisma } from '@prisma/client';

/**
 * A flood wait holds the whole MTProto account: its other pending moves due
 * before the end of the wait are deferred to it, in their previous order and
 * one millisecond apart. Distinct times keep the reconcile_due wake moving
 * forward as they are converged, so its no-progress backoff never mistakes a
 * long queue of the same account for a stuck one. Times are UTC like Prisma's.
 */
export const deferAccountMovesSql = (
  postId: string,
  sourceId: string,
  until: Date,
) => {
  const end = Prisma.sql`(${until.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  return Prisma.sql`
    UPDATE "TelegramManagedPost" AS post
    SET "scheduleCheckAt" = ${end} + deferred.rank * interval '1 millisecond'
    FROM (
      SELECT "id", row_number() OVER (ORDER BY "scheduleCheckAt", "id") AS rank
      FROM "TelegramManagedPost"
      WHERE "id" <> ${postId}
        AND "sourceType" = 'MTPROTO'
        AND "sourceId" = ${sourceId}
        AND "status" IN ('SCHEDULED', 'PUBLISHING', 'FAILED')
        AND "scheduleTargetAt" IS NOT NULL
        AND "scheduleCheckAt" < ${end}
    ) AS deferred
    WHERE post."id" = deferred."id"`;
};
