import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';

export type CampaignUnsubscribes = {
  /** Everyone known to have subscribed through the campaign's links. */
  subscribed: number;
  /** Those of them who are no longer in the channel. */
  left: number;
  percent: number;
};

type Row = { adCampaignId: string; subscribed: bigint | number; remaining: bigint | number };

/**
 * Who subscribed through a campaign's links and who stayed, from the stored
 * counters. Telegram's joined counter falls when people leave, so every rise
 * between two syncs is new subscribers. When requests were accepted in that
 * step, the fall of pending requests also counts those who left before the sync.
 * Each link is followed on its own: links are synced at different moments, and
 * pending requests are not subscribers. Numbers cover the whole links, even
 * when a window narrows the campaign's own counters. One query per page.
 * Limits of the counters: requests withdrawn or declined in the same step in
 * which others joined look like people who left, and a link taken over from
 * another campaign starts with everyone it had at that moment.
 */
export async function loadCampaignUnsubscribes(
  prisma: PrismaService,
  workspaceId: string,
  campaigns: Array<{ id: string; inviteLinks: unknown[] }>,
) {
  const ids = campaigns.filter(({ inviteLinks }) => inviteLinks.length).map(({ id }) => id);
  if (!ids.length) return new Map<string, CampaignUnsubscribes>();
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    WITH links AS (
      SELECT id, "adCampaignId", "joinedCount", "requestedCount",
        ("joinedObserved" IS TRUE OR "joinedObservedAt" IS NOT NULL
          OR ("joinedObserved" IS NULL AND "lastSyncedAt" IS NOT NULL)) AS known
      FROM "TelegramInviteLink"
      WHERE "workspaceId" = ${workspaceId} AND "adCampaignId" IN (${Prisma.join(ids)})
    ), points AS (
      SELECT l."adCampaignId", l.id, s."syncedAt" AS at, s."joinedCount" AS joined, s."requestedCount" AS pending
      FROM links l
      JOIN "TelegramInviteLinkSnapshot" s
        ON s."workspaceId" = ${workspaceId} AND s."inviteLinkId" = l.id AND s."adCampaignId" = l."adCampaignId"
      WHERE l.known AND s."joinedCount" IS NOT NULL
      UNION ALL
      SELECT "adCampaignId", id, 'infinity'::timestamp, "joinedCount", "requestedCount" FROM links WHERE known
    ), steps AS (
      SELECT *, LAG(joined) OVER link AS "joinedBefore", LAG(pending) OVER link AS "pendingBefore"
      FROM points WINDOW link AS (PARTITION BY id ORDER BY at)
    )
    SELECT "adCampaignId",
      SUM(CASE WHEN "joinedBefore" IS NULL THEN joined
        WHEN joined > "joinedBefore" THEN GREATEST(joined - "joinedBefore", "pendingBefore" - pending)
        ELSE 0 END) AS subscribed,
      SUM(joined) FILTER (WHERE at = 'infinity'::timestamp) AS remaining
    FROM steps GROUP BY "adCampaignId"
  `);
  return new Map(rows.flatMap((row): Array<[string, CampaignUnsubscribes]> => {
    const subscribed = Number(row.subscribed);
    // Nobody subscribed yet: there is no share to show.
    if (!(subscribed > 0)) return [];
    const left = subscribed - Number(row.remaining);
    return [[row.adCampaignId, { subscribed, left, percent: Math.round((left / subscribed) * 1000) / 10 }]];
  }));
}
