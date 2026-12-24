import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { utcDateKey } from '../../telegram/telegram-ad-sales/domain/timezone';

/**
 * Campaign links (revoked ones too: their counters still feed the metrics) without a window would credit everything the link admitted
 * before the ad (all-time counter). Give each such link a default window that
 * starts on the campaign start day, so the daily refresh counts only joins
 * since the ad. Existing windows (owner-configured) are never touched.
 */
export async function ensureDefaultCampaignInviteWindows(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
) {
  if (!channelIds.length) return 0;
  const links = await prisma.telegramInviteLink.findMany({
    where: {
      workspaceId, telegramChannelId: { in: channelIds },
      adCampaignId: { not: null }, adCampaign: { endedAt: null },
    },
    select: {
      id: true,
      campaignWindows: { select: { adCampaignId: true } },
      adCampaign: { select: { id: true, startedAt: true, placementDate: true, workspace: { select: { timezone: true } } } },
    },
  });
  const data = links.flatMap(({ id, adCampaign, campaignWindows }) => {
    // A window left from a previous campaign must not block this campaign's default window.
    if (adCampaign && campaignWindows.some((w) => w.adCampaignId === adCampaign.id)) return [];
    const start = adCampaign?.startedAt ?? adCampaign?.placementDate;
    if (!adCampaign || !start) return [];
    const timezone = adCampaign.workspace.timezone;
    return [{
      adCampaignId: adCampaign.id, inviteLinkId: id, fromDate: utcDateKey(start, timezone),
      timezone, currentRequests: false,
    }];
  });
  if (!data.length) return 0;
  const created = await prisma.adCampaignInviteLinkWindow.createMany({ data, skipDuplicates: true });
  return created.count;
}

/** Pick stale intervals per included channel. Each interval is eligible once per day. */
export async function loadDueCampaignInviteWindows(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  now: Date,
) {
  if (!channelIds.length)
    return new Map<string, { campaignId: string; inviteLinkId: string }[]>();
  await ensureDefaultCampaignInviteWindows(prisma, workspaceId, channelIds);
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const rows = await prisma.$queryRaw<
    Array<{ channelId: string; campaignId: string; inviteLinkId: string }>
  >`
    SELECT
      l."telegramChannelId" AS "channelId", c.id AS "campaignId", l.id AS "inviteLinkId"
    FROM "AdCampaignInviteLinkWindow" w
    JOIN "AdCampaign" c ON c.id = w."adCampaignId"
    JOIN "TelegramInviteLink" l ON l.id = w."inviteLinkId" AND l."adCampaignId" = c.id
    WHERE c."workspaceId" = ${workspaceId} AND c."endedAt" IS NULL
      AND l."workspaceId" = ${workspaceId}
      AND l."telegramChannelId" IN (${Prisma.join(channelIds)})
      AND COALESCE(w."lastAttemptAt", w."computedAt", 'epoch'::timestamp) <= ${cutoff}
    ORDER BY l."telegramChannelId", COALESCE(w."lastAttemptAt", w."computedAt", 'epoch'::timestamp), l.id
  `;
  const byChannel = new Map<string, { campaignId: string; inviteLinkId: string }[]>();
  for (const row of rows) {
    const entries = byChannel.get(row.channelId) ?? [];
    entries.push(row);
    byChannel.set(row.channelId, entries);
  }
  return byChannel;
}
