import { ConflictException } from '@nestjs/common';
import { Prisma, type TelegramAdSalePlacement } from '@prisma/client';

type SoldPlacement = Pick<
  TelegramAdSalePlacement,
  | 'id'
  | 'workspaceId'
  | 'telegramChannelId'
  | 'managedPostId'
  | 'telegramPostId'
  | 'status'
  | 'deletedAt'
  | 'deleteAfterHoursSnapshot'
  | 'isPermanentSnapshot'
>;
type LinkedPost = {
  id: string;
  published: boolean;
  busy: boolean;
  publishedAt: Date | null;
  deleteAt: Date | null;
  deleteAfterHours: number | null;
  soldElsewhere: number | null;
};

/** Longer than any number of hours, so a permanent sale wins over the others. */
const PERMANENT = 2_147_483_647;

/** The post is being sent, or nobody knows yet whether it was. */
const busy = Prisma.sql`(post."status" = 'PUBLISHING' OR (
  post."status" <> 'PUBLISHED' AND (
    (post."deliveryClaimOwner" IS NOT NULL AND (post."deliveryClaimExpiresAt" IS NULL
      OR post."deliveryClaimExpiresAt" > (now() AT TIME ZONE 'UTC')))
    OR EXISTS (
      SELECT 1 FROM "TelegramManagedPostSendOperation" AS operation
      WHERE operation."postId" = post."id"
        AND operation."status" IN ('STARTED', 'UNKNOWN')
    )
  )
))`;

/** The linked posts whose removal time is not the sold one, with that time. */
async function postsToMove(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  placement: SoldPlacement,
) {
  const { id, workspaceId, telegramChannelId, managedPostId } = placement;
  const telegramPostId = managedPostId ? null : placement.telegramPostId;
  const sold = placement.isPermanentSnapshot
    ? PERMANENT
    : placement.deleteAfterHoursSnapshot;
  if (
    (!managedPostId && !telegramPostId) ||
    sold === null ||
    placement.deletedAt ||
    placement.status === 'CANCELLED'
  )
    return [];
  const posts = await db.$queryRaw<LinkedPost[]>`
    SELECT post."id", post."publishedAt", post."deleteAt", post."deleteAfterHours",
      post."status" = 'PUBLISHED' AS "published",
      ${busy} AS "busy",
      (SELECT max(CASE WHEN other."isPermanentSnapshot" THEN ${PERMANENT}::int
          ELSE other."deleteAfterHoursSnapshot" END)
        FROM "TelegramAdSalePlacement" AS other
        WHERE other."id" <> ${id} AND other."workspaceId" = ${workspaceId}
          AND other."status" <> 'CANCELLED' AND other."deletedAt" IS NULL
          AND (other."managedPostId" = post."id" OR (other."managedPostId" IS NULL
            AND other."telegramPostId" = post."telegramPostId"))
      ) AS "soldElsewhere"
    FROM "TelegramManagedPost" AS post
    WHERE post."workspaceId" = ${workspaceId}
      AND post."telegramChannelId" = ${telegramChannelId}
      AND post."telegramRemoteStatus" <> 'AUTO_DELETED'
      AND (post."id" = ${managedPostId} OR EXISTS (
        SELECT 1 FROM "TelegramPost" AS message
        WHERE message."id" = ${telegramPostId}
          AND message."telegramChannelId" = post."telegramChannelId"
          AND (post."telegramPostId" = message."id"
            OR message."telegramMessageId" = ANY(post."telegramMessageIds"))
      ))`;
  return posts.flatMap((post) => {
    // One post can serve two sales: neither may lose the time it paid for.
    const longest = Math.max(sold, post.soldElsewhere ?? 0);
    // A post supports 24, 48 and 72 hours. The placement keeps any other time.
    const hours = [24, 48, 72].find((value) => value === longest) ?? null;
    const deleteAt =
      post.published && post.publishedAt && hours
        ? new Date(post.publishedAt.getTime() + hours * 3_600_000)
        : null;
    return post.deleteAfterHours === hours &&
      (!post.published || post.deleteAt?.getTime() === deleteAt?.getTime())
      ? []
      : [{ id: post.id, busy: post.busy, hours }];
  });
}

const beingPublished = () =>
  new ConflictException(
    'The post is being published right now, or its delivery is not confirmed yet. Try again later or verify the post.',
  );

/** Asks before the steps that a refusal could not undo: a new schedule, a group. */
export async function assertSoldRemovalCanMove(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  placement: SoldPlacement,
) {
  if ((await postsToMove(db, placement)).some((post) => post.busy))
    throw beingPublished();
}

/**
 * A managed post has a removal time of its own and is removed by it, whatever
 * the deal says. Call this in the transaction that links a post to a placement
 * or changes the sold format: the linked post then takes the sold removal time.
 * The managed post of the placement is the linked one; without it, the post of
 * its message.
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
  for (const { id, hours } of await postsToMove(tx, placement)) {
    // The state is checked again under the lock. The revision makes a check of
    // the native schedule that read the old removal time write nothing.
    const moved = await tx.$executeRaw`
      WITH free AS (
        SELECT post."id" FROM "TelegramManagedPost" AS post
        WHERE post."id" = ${id} AND NOT ${busy}
        FOR NO KEY UPDATE OF post SKIP LOCKED
      )
      UPDATE "TelegramManagedPost" AS post
      SET "deleteAfterHours" = ${hours}::int,
        "deleteAt" = CASE WHEN post."status" = 'PUBLISHED'
          THEN post."publishedAt" + ${hours}::int * interval '1 hour' END,
        "scheduleIntentRevision" = post."scheduleIntentRevision"
          + CASE WHEN post."status" = 'SCHEDULED' THEN 1 ELSE 0 END
      FROM free WHERE post."id" = free."id"`;
    if (!moved) throw beingPublished();
  }
}
