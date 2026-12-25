import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';

const startOf = (alias: Prisma.Sql) =>
  Prisma.sql`COALESCE(${alias}."startedAt", ${alias}."placementDate", ${alias}."createdAt")`;

/** The link served an earlier campaign than `c`, so `c` must not be credited with what that one brought. */
function linkReusedSql(linkId: Prisma.Sql) {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "AdCampaign" earlier
    WHERE earlier."workspaceId" = c."workspaceId" AND earlier.id <> c.id
      AND ${startOf(Prisma.sql`earlier`)} < ${startOf(Prisma.sql`c`)}
      AND (
        earlier."telegramInviteLinkId" = ${linkId}
        OR EXISTS (SELECT 1 FROM "TelegramInviteLinkSnapshot" seen
          WHERE seen."inviteLinkId" = ${linkId} AND seen."adCampaignId" = earlier.id)
        OR EXISTS (SELECT 1 FROM "AdCampaignInviteLinkWindow" held
          WHERE held."inviteLinkId" = ${linkId} AND held."adCampaignId" = earlier.id)
      )
  )`;
}

/**
 * Whether window `w` of campaign `c` may narrow the campaign's numbers: the
 * user set it (configurationToken), or the link is really shared with an
 * earlier campaign. Any other window is ignored and the campaign counts
 * everything Telegram reports for the link.
 */
export const effectiveWindowSql = Prisma.sql`(
  w."configurationToken" IS NOT NULL OR ${linkReusedSql(Prisma.sql`w."inviteLinkId"`)}
)`;

export async function loadEffectiveWindowIds(prisma: PrismaService, campaignIds: string[]) {
  if (!campaignIds.length) return new Set<string>();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT w.id FROM "AdCampaignInviteLinkWindow" w
    JOIN "AdCampaign" c ON c.id = w."adCampaignId"
    WHERE c.id IN (${Prisma.join(campaignIds)}) AND ${effectiveWindowSql}
  `;
  return new Set(rows.map((row) => row.id));
}

/** Which of these campaign links need a default window: only the reused ones. */
export async function loadReusedCampaignLinkIds(prisma: PrismaService, linkIds: string[]) {
  if (!linkIds.length) return new Set<string>();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM "TelegramInviteLink" l
    JOIN "AdCampaign" c ON c.id = l."adCampaignId"
    WHERE l.id IN (${Prisma.join(linkIds)}) AND ${linkReusedSql(Prisma.sql`l.id`)}
  `;
  return new Set(rows.map((row) => row.id));
}

/**
 * Links about to leave their campaign. Keeps a dated record of who had them:
 * without it, a link moved before the next sync looks new to the next campaign,
 * which would count the same people again.
 */
export async function rememberLinkOwners(
  db: Pick<Prisma.TransactionClient, 'telegramInviteLink' | 'telegramInviteLinkSnapshot'>,
  leaving: Prisma.TelegramInviteLinkWhereInput,
) {
  const links = await db.telegramInviteLink.findMany({
    where: { AND: [leaving, { adCampaignId: { not: null } }] },
    select: {
      id: true, workspaceId: true, telegramChannelId: true, adCampaignId: true,
      joinedCount: true, requestedCount: true, joinedObserved: true, requestedObserved: true, isRevoked: true,
    },
  });
  if (!links.length) return;
  const syncedAt = new Date();
  await db.telegramInviteLinkSnapshot.createMany({
    data: links.map((link) => ({
      workspaceId: link.workspaceId, telegramChannelId: link.telegramChannelId,
      inviteLinkId: link.id, adCampaignId: link.adCampaignId, syncedAt, isRevoked: link.isRevoked,
      joinedCount: link.joinedObserved === false ? null : link.joinedCount,
      requestedCount: link.requestedObserved === false ? null : link.requestedCount,
    })),
    skipDuplicates: true,
  });
}
