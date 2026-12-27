import { ConflictException } from '@nestjs/common';
import { Prisma, type TelegramAdSalePlacement } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AdFormatChoice } from '@telegram-system/shared';
import { chosenPlacementFormat } from './telegram-ad-sales-placement-format';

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

/** Whether the message `id` was sent by the post. */
const sentAs = (id: Prisma.Sql) => Prisma.sql`EXISTS (
  SELECT 1 FROM "TelegramPost" AS message
  WHERE message."id" = ${id}
    AND message."telegramChannelId" = post."telegramChannelId"
    AND (message."id" = post."telegramPostId"
      OR message."telegramMessageId" = ANY(post."telegramMessageIds"))
)`;

/** The linked posts whose removal time is not the sold one, with that time. */
async function postsToMove(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  placement: SoldPlacement,
  requireFree = false,
  requireUnpublished = false,
) {
  const { id, workspaceId, telegramChannelId, managedPostId } = placement;
  const telegramPostId = managedPostId ? null : placement.telegramPostId;
  const sold = placement.isPermanentSnapshot
    ? PERMANENT
    : placement.deleteAfterHoursSnapshot;
  if (
    (!managedPostId && !telegramPostId) ||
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
            AND ${sentAs(Prisma.sql`other."telegramPostId"`)}))
      ) AS "soldElsewhere"
    FROM "TelegramManagedPost" AS post
    WHERE post."workspaceId" = ${workspaceId}
      AND post."telegramChannelId" = ${telegramChannelId}
      AND post."telegramRemoteStatus" <> 'AUTO_DELETED'
      AND (post."id" = ${managedPostId}
        OR ${sentAs(Prisma.sql`${telegramPostId}`)})`;
  return posts.flatMap((post) => {
    if ((requireFree && post.busy) || (requireUnpublished && post.published))
      return [{ id: post.id, busy: true, hours: null }];
    if (sold === null && post.soldElsewhere === null) return [];
    // One post can serve two sales: neither may lose the time it paid for.
    const longest = Math.max(sold ?? 0, post.soldElsewhere ?? 0);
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
  requireFree = false,
  requireUnpublished = false,
) {
  if (
    (await postsToMove(db, placement, requireFree, requireUnpublished)).some(
      (post) => post.busy,
    )
  )
    throw beingPublished();
}

/**
 * The same question for a whole edit of a deal, before its first write: its
 * payments and placements are saved one by one, so a later refusal keeps them.
 */
export async function assertDealEditCanMoveRemoval(
  db: Pick<
    PrismaService,
    'telegramAdSalePlacement' | 'telegramAdProduct' | '$queryRaw'
  >,
  workspaceId: string,
  saleId: string,
  edits: Array<
    AdFormatChoice & {
      id: string;
      telegramAdProductId?: string | null;
      postAttachment?: { managedPostId?: string } | null;
    }
  >,
) {
  const asked = edits.filter(
    (edit) =>
      edit.telegramAdProductId !== undefined ||
      edit.feedDurationHours !== undefined ||
      edit.isPermanent !== undefined ||
      edit.topDurationMinutes !== undefined ||
      edit.postAttachment?.managedPostId,
  );
  if (!asked.length) return;
  const placements = await db.telegramAdSalePlacement.findMany({
    where: {
      id: { in: asked.map((edit) => edit.id) },
      workspaceId,
      telegramAdSaleId: saleId,
    },
  });
  for (const edit of asked) {
    const placement = placements.find((item) => item.id === edit.id);
    if (!placement) continue;
    const format = await chosenPlacementFormat(db, placement, edit);
    const next = {
      ...placement,
      managedPostId:
        edit.postAttachment?.managedPostId ?? placement.managedPostId,
      ...format,
    };
    if (
      next.managedPostId !== placement.managedPostId ||
      format ||
      next.deleteAfterHoursSnapshot !== placement.deleteAfterHoursSnapshot ||
      next.isPermanentSnapshot !== placement.isPermanentSnapshot
    )
      await assertSoldRemovalCanMove(
        db,
        next,
        Boolean(format) || next.managedPostId !== placement.managedPostId,
        Boolean(format),
      );
  }
}

/**
 * The managed post a placement keeps when a message is linked to it. The two
 * links are one advert: a managed post that sent other messages, or a message
 * that another managed post sent, ends the old link. Otherwise the deal would
 * go on changing and deleting the post that was replaced.
 */
export async function managedPostKeptWithMessage(
  db: Pick<PrismaService, 'telegramManagedPost' | 'telegramPost'>,
  placement: Pick<
    SoldPlacement,
    'workspaceId' | 'telegramChannelId' | 'managedPostId'
  >,
  telegramPostId: string,
) {
  const { managedPostId, workspaceId, telegramChannelId } = placement;
  if (!managedPostId) return null;
  const scope = { workspaceId, telegramChannelId };
  const message = await db.telegramPost.findFirst({
    where: { id: telegramPostId, ...scope },
    select: { telegramMessageId: true },
  });
  if (!message) return managedPostId;
  const sent = [
    { telegramPostId },
    { telegramMessageIds: { has: message.telegramMessageId } },
  ];
  const posts = await db.telegramManagedPost.findMany({
    where: { ...scope, OR: [{ id: managedPostId }, ...sent] },
    select: { id: true, telegramPostId: true, telegramMessageIds: true },
  });
  const current = posts.find((post) => post.id === managedPostId);
  if (
    current?.telegramPostId === telegramPostId ||
    current?.telegramMessageIds.includes(message.telegramMessageId)
  )
    return managedPostId;
  const sentByAnother = posts.some((post) => post.id !== managedPostId);
  return sentByAnother ||
    current?.telegramPostId ||
    current?.telegramMessageIds.length
    ? null
    : managedPostId;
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
 * is being written, refuses the change. `updatedAt` and `scheduleIntentRevision`
 * stay, because schedules, sends and moves use them to see that the post changed.
 */
export async function moveSoldRemovalToPost(
  tx: Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>,
  placement: SoldPlacement,
) {
  for (const initial of await postsToMove(tx, placement)) {
    const { id } = initial;
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT post."id" FROM "TelegramManagedPost" AS post
      WHERE post."id" = ${id} AND NOT ${busy}
      FOR NO KEY UPDATE OF post SKIP LOCKED`;
    if (!locked.length) throw beingPublished();
    // Another sale may have committed between the first read and this lock.
    const current = (await postsToMove(tx, placement)).find(
      (post) => post.id === id,
    );
    if (!current) continue;
    const moved = await tx.$executeRaw`
      UPDATE "TelegramManagedPost" AS post
      SET "deleteAfterHours" = ${current.hours}::int,
        "deleteAt" = CASE WHEN post."status" = 'PUBLISHED'
          THEN post."publishedAt" + ${current.hours}::int * interval '1 hour' END
      WHERE post."id" = ${id}`;
    if (!moved) throw beingPublished();
  }
}
