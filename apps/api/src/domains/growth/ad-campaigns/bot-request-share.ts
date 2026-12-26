import type { PrismaService } from '../../../prisma/prisma.service';
import {
  readInviteLinkPeriodActivity,
  type InviteLinkPeriodActivity,
} from '../../telegram/telegram-channels/telegram-channel-traffic-period';
import { splitBotRequestsByReach } from './bot-request-split';

type PeriodReader = (
  workspaceId: string,
  linkIds: string[],
  from: Date,
  to: Date,
) => Promise<Pick<InviteLinkPeriodActivity, 'requests'>[]>;

type Window = { id: string; from: Date; to: Date };

/** Windows that overlap (closed intervals) are merged into one period. */
function mergePeriods(windows: Window[]) {
  const sorted = [...windows].sort(
    (a, b) => +a.from - +b.from || (a.id < b.id ? -1 : 1),
  );
  const clusters: { from: Date; to: Date; ids: string[] }[] = [];
  for (const window of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && window.from <= last.to) {
      if (window.to > last.to) last.to = window.to;
      last.ids.push(window.id);
    } else
      clusters.push({ from: window.from, to: window.to, ids: [window.id] });
  }
  return clusters;
}

/**
 * Bot requests credited to each campaign. For every bot link tracked by
 * campaigns, tracked windows are merged into periods; the requests that came
 * through the link in a period (the same snapshot reader the dashboard uses)
 * are split by reach between ALL sources live in that period on the link's
 * channel: every ad of the channel (post views) and every published VP
 * delivery (post views). Ads of other periods do not take part. One shared
 * formula for list and detail; untracked campaigns are absent from the result.
 */
export async function campaignBotRequestShares(
  prisma: PrismaService,
  workspaceId: string,
  campaignIds: string[],
  options: { now?: Date; readPeriod?: PeriodReader; linkIds?: string[] } = {},
): Promise<Map<string, number>> {
  const shares = new Map<string, number>();
  if (!campaignIds.length) return shares;
  const now = options.now ?? new Date();
  const readPeriod: PeriodReader =
    options.readPeriod ??
    ((ws, ids, from, to) =>
      readInviteLinkPeriodActivity(prisma, ws, ids, from, to));
  const own = options.linkIds === undefined ? await prisma.adCampaignBotInviteLink.findMany({
    where: { adCampaignId: { in: campaignIds }, adCampaign: { workspaceId } },
    select: { inviteLinkId: true },
  }) : [];
  const linkIds = options.linkIds ?? [...new Set(own.map((row) => row.inviteLinkId))];
  if (!linkIds.length) return shares;
  const rows = await prisma.adCampaignBotInviteLink.findMany({
    where: {
      inviteLinkId: { in: linkIds },
      adCampaign: { workspaceId, excludeFromAnalytics: false },
    },
    select: {
      adCampaignId: true,
      inviteLinkId: true,
      inviteLink: { select: { telegramChannelId: true } },
      adCampaign: { select: { startedAt: true, endedAt: true } },
    },
  });
  for (const linkId of linkIds) {
    const onLink = rows.filter((row) => row.inviteLinkId === linkId);
    const channelId = onLink[0]?.inviteLink.telegramChannelId;
    const tracked: Window[] = onLink.flatMap((row) =>
      row.adCampaign.startedAt
        ? [
            {
              id: row.adCampaignId,
              from: row.adCampaign.startedAt,
              to: row.adCampaign.endedAt ?? now,
            },
          ]
        : [],
    );
    for (const period of mergePeriods(tracked)) {
      const [activity, ads, deliveries] = await Promise.all([
        readPeriod(workspaceId, [linkId], period.from, period.to),
        prisma.adCampaign.findMany({
          where: {
            workspaceId,
            telegramChannelId: channelId,
            excludeFromAnalytics: false,
            startedAt: { lte: period.to },
            OR: [{ endedAt: null }, { endedAt: { gte: period.from } }],
          },
          select: { id: true, sourcePostViews: true },
        }),
        prisma.mutualPromotionPostDelivery.findMany({
          where: {
            workspaceId,
            telegramChannelId: channelId,
            status: 'PUBLISHED',
            publishedAt: { gte: period.from, lte: period.to },
          },
          select: {
            id: true,
            managedPost: {
              select: { telegramPost: { select: { viewsCount: true } } },
            },
          },
        }),
      ]);
      const total = (activity ?? []).reduce(
        (sum, item) => sum + Number(item.requests ?? 0),
        0,
      );
      const split = splitBotRequestsByReach(total, [
        ...ads.map((ad) => ({ id: `ad:${ad.id}`, reach: ad.sourcePostViews })),
        ...deliveries.map((d) => ({
          id: `vp:${d.id}`,
          reach: d.managedPost?.telegramPost?.viewsCount,
        })),
        // Tracked campaigns always take part, even if the ad query missed them.
        ...period.ids.map((id) => ({ id: `ad:${id}`, reach: 0 })),
      ]);
      for (const id of period.ids) {
        shares.set(id, (shares.get(id) ?? 0) + (split.get(`ad:${id}`) ?? 0));
      }
    }
  }
  return shares;
}
