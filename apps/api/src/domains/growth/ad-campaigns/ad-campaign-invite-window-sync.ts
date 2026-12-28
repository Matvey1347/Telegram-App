import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { utcDateKey } from '../../telegram/telegram-ad-sales/domain/timezone';
import { effectiveWindowSql, loadReusedCampaignLinkIds } from './ad-campaign-effective-windows';

/**
 * A link reused from an earlier campaign (revoked ones too) gets a default
 * window from this campaign's start day, so joins are not counted twice. A link
 * with a single campaign gets none: people often arrive before the date written
 * on the campaign, and all of them are this campaign's. Existing windows are
 * never touched.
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
      // Ended campaigns too: a reused link must not credit them with its whole past.
      adCampaignId: { not: null },
    },
    select: {
      id: true,
      campaignWindows: { select: { adCampaignId: true } },
      adCampaign: { select: { id: true, startedAt: true, placementDate: true, workspace: { select: { timezone: true } } } },
    },
  });
  const reused = await loadReusedCampaignLinkIds(prisma, links.map((link) => link.id));
  const data = links.flatMap(({ id, adCampaign, campaignWindows }) => {
    if (!reused.has(id)) return [];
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
    WHERE c."workspaceId" = ${workspaceId} AND (c."endedAt" IS NULL OR w."computedAt" IS NULL)
      AND l."workspaceId" = ${workspaceId}
      AND l."telegramChannelId" IN (${Prisma.join(channelIds)})
      AND ${effectiveWindowSql}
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
