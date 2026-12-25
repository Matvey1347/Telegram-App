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
  album: string | null;
  kind: 'AD' | 'VP';
};

/**
 * Telegram messages around the range that are a sale or a VP, whatever dates the placement or the
 * managed post carry. A post with a lost publication time, or a sale planned for another week,
 * is found here and nowhere else, so without this read it would pass for an ordinary post.
 */
export async function readProtectedHistory(
  db: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
): Promise<ProtectedMessage[]> {
  if (!channelIds.length) return [];
  const channels = Prisma.join(channelIds);
  return db.$queryRaw<ProtectedMessage[]>`
    WITH message AS (
      SELECT id, "telegramChannelId", "telegramMessageId", "rawMessage"->>'groupedId' AS album
      FROM "TelegramPost"
      WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" IN (${channels})
        AND "postDate" >= ${new Date(+from - ALBUM_MARGIN_MS)}
        AND "postDate" < ${new Date(+to + ALBUM_MARGIN_MS)}
    ), linked AS (
      -- A managed post knows its message by the stored post or by the message numbers.
      SELECT message.id, post.id AS "managedPostId", post."groupId"
      FROM message
      JOIN "TelegramManagedPost" post ON post."telegramPostId" = message.id
      UNION
      SELECT message.id, post.id, post."groupId"
      FROM "TelegramManagedPost" post
      CROSS JOIN LATERAL unnest(post."telegramMessageIds") AS number
      JOIN message ON message."telegramChannelId" = post."telegramChannelId"
        AND message."telegramMessageId" = number
      WHERE post."workspaceId" = ${workspaceId} AND post."telegramChannelId" IN (${channels})
    ), found AS (
      SELECT placement."telegramPostId" AS id, 'AD' AS kind
      FROM "TelegramAdSalePlacement" placement
      WHERE placement."workspaceId" = ${workspaceId} AND placement."telegramChannelId" IN (${channels})
        AND placement."telegramPostId" IS NOT NULL
      UNION
      SELECT linked.id, 'AD' FROM linked
      WHERE EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" placement
          WHERE placement."managedPostId" = linked."managedPostId")
        OR EXISTS (SELECT 1 FROM "PostGroup" owner
          WHERE owner.id = linked."groupId" AND owner."systemKey" = ${ADVERTISE_SYSTEM_GROUP_KEY})
      UNION
      SELECT linked.id, 'VP' FROM linked
      WHERE EXISTS (SELECT 1 FROM "PostGroup" owner
          WHERE owner.id = linked."groupId" AND owner."systemKey" = ${MUTUAL_PROMOTION_SYSTEM_GROUP_KEY})
        OR EXISTS (SELECT 1 FROM "MutualPromotionPostDelivery" delivery
          WHERE delivery."managedPostId" = linked."managedPostId")
    )
    SELECT message.id, message."telegramChannelId", message.album, found.kind
    FROM message JOIN found ON found.id = message.id`;
}
