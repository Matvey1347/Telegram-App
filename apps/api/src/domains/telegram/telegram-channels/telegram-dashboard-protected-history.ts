import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
} from './telegram-channels.internal';

/** An album goes out within a moment: its members just outside the range still belong to it. */
const ALBUM_MARGIN_MS = 60_000;

export type ProtectedMessage = {
  id: string;
  telegramChannelId: string;
  telegramMessageId: string;
  album: string | null;
  kind: 'AD' | 'VP';
};

/** A managed post of the range: it names the messages it went out as. */
type RangePost = {
  telegramChannelId: string;
  telegramPostId: string | null;
  telegramMessageIds: string[];
};

/**
 * The messages of the range that are a sale or a VP, whatever dates the placement or the managed
 * post carry. A post with a lost publication time, or a sale planned for another week, is found
 * here and nowhere else, so without this read it would pass for an ordinary post.
 *
 * The read starts from the messages the calendar shows (the range and what its posts name) and
 * takes the links of those alone. The links are not cut by their own dates: a sale moved to another
 * week would then show its message to a reader without the right.
 * Placements by stored post and posts known by number alone have no index of their own: finding them
 * still reads those two tables by channel, once per request.
 */
export async function readProtectedHistory(
  db: PrismaService,
  ...range: Parameters<typeof protectedHistoryQuery>
): Promise<ProtectedMessage[]> {
  if (!range[1].length) return [];
  return db.$queryRaw<ProtectedMessage[]>(protectedHistoryQuery(...range));
}

export function protectedHistoryQuery(
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
  posts: RangePost[],
) {
  const channels = Prisma.join(channelIds);
  const stored = posts.flatMap((post) => post.telegramPostId ?? []);
  const sent = posts.flatMap((post) =>
    post.telegramMessageIds.map((number) => ({
      channel: post.telegramChannelId,
      number,
    })),
  );
  return Prisma.sql`
    WITH message AS (
      SELECT id, "telegramChannelId", "telegramMessageId", NULLIF("rawMessage"->>'groupedId', '') AS album
      FROM "TelegramPost"
      WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" IN (${channels})
        AND "postDate" >= ${new Date(+from - ALBUM_MARGIN_MS)}
        AND "postDate" < ${new Date(+to + ALBUM_MARGIN_MS)}
      UNION
      SELECT id, "telegramChannelId", "telegramMessageId", NULLIF("rawMessage"->>'groupedId', '')
      FROM "TelegramPost"
      WHERE "workspaceId" = ${workspaceId} AND id = ANY(${stored}::text[])
      UNION
      SELECT history.id, history."telegramChannelId", history."telegramMessageId",
        NULLIF(history."rawMessage"->>'groupedId', '')
      FROM unnest(${sent.map((m) => m.channel)}::text[], ${sent.map((m) => m.number)}::text[])
        AS named(channel, number)
      JOIN "TelegramPost" history ON history."telegramChannelId" = named.channel
        AND history."telegramMessageId" = named.number
      WHERE history."workspaceId" = ${workspaceId}
    ), numbered AS MATERIALIZED (
      -- A stored post says the first message; only these may name a message it does not.
      -- Read once: joined in place, the channel would be read again for every message.
      SELECT post.id, post."groupId", post."telegramChannelId", number
      FROM "TelegramManagedPost" post
      CROSS JOIN LATERAL unnest(post."telegramMessageIds") AS number
      WHERE post."workspaceId" = ${workspaceId} AND post."telegramChannelId" IN (${channels})
        AND (post."telegramPostId" IS NULL OR cardinality(post."telegramMessageIds") > 1)
        AND number IN (SELECT "telegramMessageId" FROM message)
    ), linked AS (
      SELECT message.id, post.id AS "managedPostId", post."groupId"
      FROM message
      -- One index lookup per message: a plain join reads every post of a long history.
      CROSS JOIN LATERAL (
        SELECT id, "groupId" FROM "TelegramManagedPost"
        WHERE "telegramPostId" = message.id OFFSET 0
      ) post
      UNION
      SELECT message.id, numbered.id, numbered."groupId"
      FROM message
      JOIN numbered ON numbered."telegramChannelId" = message."telegramChannelId"
        AND numbered.number = message."telegramMessageId"
    ), found AS (
      SELECT message.id, 'AD' AS kind
      FROM message
      JOIN "TelegramAdSalePlacement" placement ON placement."telegramPostId" = message.id
      WHERE placement."workspaceId" = ${workspaceId} AND placement."telegramChannelId" IN (${channels})
      UNION
      SELECT linked.id, 'AD' FROM linked
      CROSS JOIN LATERAL (
        SELECT 1 FROM "TelegramAdSalePlacement"
        WHERE "managedPostId" = linked."managedPostId" LIMIT 1
      ) sale
      UNION
      SELECT linked.id, 'AD' FROM linked
      WHERE EXISTS (SELECT 1 FROM "PostGroup" owner
          WHERE owner.id = linked."groupId" AND owner."systemKey" = ${ADVERTISE_SYSTEM_GROUP_KEY})
      UNION
      SELECT linked.id, 'VP' FROM linked
      WHERE EXISTS (SELECT 1 FROM "PostGroup" owner
          WHERE owner.id = linked."groupId" AND owner."systemKey" = ${MUTUAL_PROMOTION_SYSTEM_GROUP_KEY})
        OR EXISTS (SELECT 1 FROM "MutualPromotionPostDelivery" delivery
          WHERE delivery."managedPostId" = linked."managedPostId")
    ), taken AS (
      SELECT DISTINCT message."telegramChannelId", COALESCE(message.album, 'post:' || message.id) AS key, found.kind
      FROM message JOIN found ON found.id = message.id
    )
    SELECT message.id, message."telegramChannelId", message."telegramMessageId", message.album, taken.kind
    FROM message
    JOIN taken ON taken."telegramChannelId" = message."telegramChannelId"
      AND taken.key = COALESCE(message.album, 'post:' || message.id)`;
}
