import type { PrismaService } from '../../../prisma/prisma.service';
import { readInviteLinkPeriodActivity } from '../../telegram/telegram-channels/telegram-channel-traffic-period';

export type RequestLink = {
  id: string;
  bot: boolean;
  opened: Date | null;
  observed: Date | null;
  requests: number | null;
};

// Keep archived channels and revoked links. A first observation can include
// several days of requests, so it cannot be folded into a single cached day.
export function requestLinks(
  prisma: PrismaService,
  workspaceId: string,
  from: Date,
  to: Date,
) {
  return prisma.$queryRaw<RequestLink[]>`
    SELECT l.id, l."telegramCreatedAt" AS opened,
      COALESCE(c."botInviteLinkId" = l.id, false) OR EXISTS (
        SELECT 1 FROM "AdCampaignBotInviteLink" b
        WHERE b."inviteLinkId" = l.id AND b.kind = 'BOT'
      ) AS bot,
      first."syncedAt" AS observed,
      first."requestedCount" + CASE WHEN l."createsJoinRequest"
        THEN first."joinedCount" ELSE 0 END AS requests
    FROM "TelegramInviteLink" l
    JOIN "TelegramChannel" c ON c.id = l."telegramChannelId" AND c."workspaceId" = l."workspaceId"
    LEFT JOIN LATERAL (
      SELECT "syncedAt", "requestedCount", "joinedCount"
      FROM "TelegramInviteLinkSnapshot"
      WHERE "workspaceId" = ${workspaceId} AND "inviteLinkId" = l.id
        AND l."telegramCreatedAt" BETWEEN ${from} AND ${to}
        AND "joinedCount" IS NOT NULL AND "requestedCount" IS NOT NULL
      ORDER BY "syncedAt" LIMIT 1
    ) first ON true
    WHERE l."workspaceId" = ${workspaceId}
  `;
}

type Activity = {
  kind: 'BOT' | 'OTHER';
  activity: { requests: number | null };
};
export async function requestActivities(
  prisma: PrismaService,
  workspaceId: string,
  links: RequestLink[],
  periods: { from: Date; to: Date }[],
) {
  const ids = links.map((link) => link.id);
  const bots = new Set(links.filter((link) => link.bot).map((link) => link.id));
  const results: Activity[][] = [];
  for (const { from, to } of periods) {
    const rows = await readInviteLinkPeriodActivity(
      prisma,
      workspaceId,
      ids,
      from,
      to,
    );
    results.push(
      rows.map((activity) => ({
        kind: bots.has(activity.inviteLinkId) ? 'BOT' : 'OTHER',
        activity,
      })),
    );
  }
  return results;
}
