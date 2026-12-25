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
 * The channel bot link collects requests from every source. Attached to an ad
 * as an ordinary link it is still not the ad's own: its requests reach the ad
 * only through the reach split below.
 */
export function withoutBotLink<T extends { id: string }>(
  links: T[],
  botInviteLinkId: string | null | undefined,
): T[] {
  return botInviteLinkId
    ? links.filter((link) => link.id !== botInviteLinkId)
    : links;
}

/**
 * Bot requests credited to each campaign. A bot link is the channel's own bot
 * link (`TelegramChannel.botInviteLinkId`, the same rule the dashboard uses),
 * tracked by every ad of the channel, plus legacy `AdCampaignBotInviteLink`
 * rows, tracked only by their ads. For every bot link the windows of its
 * tracking ads are merged into periods; the requests that came through the
 * link in a period (the same snapshot reader the dashboard uses) are split by
 * reach between ALL sources live in that period on the channel: every ad
 * (post views) and every published VP delivery (post views). Ads of other
 * periods and ads that have not started yet do not take part. One shared
 * formula for list and detail; the result does not depend on which ads of a
 * period were requested.
 */
export async function campaignBotRequestShares(
  prisma: PrismaService,
  workspaceId: string,
  campaignIds: string[],
  options: { now?: Date; readPeriod?: PeriodReader } = {},
): Promise<Map<string, number>> {
  const shares = new Map<string, number>();
  if (!campaignIds.length) return shares;
  const now = options.now ?? new Date();
  const readPeriod: PeriodReader =
    options.readPeriod ??
    ((ws, ids, from, to) =>
      readInviteLinkPeriodActivity(prisma, ws, ids, from, to));
  // One read: the channels of the requested ads with all their ads.
  const channels = await prisma.telegramChannel.findMany({
    where: { workspaceId, adCampaigns: { some: { id: { in: campaignIds } } } },
    select: {
      id: true,
      botInviteLinkId: true,
      adCampaigns: {
        where: { workspaceId, excludeFromAnalytics: false },
        select: {
          id: true,
          sourcePostViews: true,
          startedAt: true,
          placementDate: true,
          createdAt: true,
          endedAt: true,
          botInviteLinks: {
            where: { kind: 'BOT' },
            select: { inviteLinkId: true },
          },
        },
      },
    },
  });
  const wanted = new Set(campaignIds);
  for (const { id: channelId, botInviteLinkId: channelLinkId, adCampaigns } of channels) {
    // The app sets placementDate, not startedAt; a future start is not live yet.
    const ads = adCampaigns
      .map((ad) => ({
        id: ad.id,
        reach: ad.sourcePostViews,
        from: ad.startedAt ?? ad.placementDate ?? ad.createdAt,
        to: ad.endedAt ?? now,
        legacyLinkIds: ad.botInviteLinks.map((link) => link.inviteLinkId),
      }))
      .filter((ad) => ad.from <= ad.to);
    const linkIds = new Set([
      ...(channelLinkId ? [channelLinkId] : []),
      ...ads.flatMap((ad) => ad.legacyLinkIds),
    ]);
    for (const linkId of linkIds) {
      const tracking = ads.filter(
        (ad) => linkId === channelLinkId || ad.legacyLinkIds.includes(linkId),
      );
      for (const period of mergePeriods(tracking)) {
        const credited = period.ids.filter((id) => wanted.has(id));
        if (!credited.length) continue;
        const [activity, deliveries] = await Promise.all([
          readPeriod(workspaceId, [linkId], period.from, period.to),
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
          ...ads
            .filter((ad) => ad.from <= period.to && ad.to >= period.from)
            .map((ad) => ({ id: `ad:${ad.id}`, reach: ad.reach })),
          ...deliveries.map((d) => ({
            id: `vp:${d.id}`,
            reach: d.managedPost?.telegramPost?.viewsCount,
          })),
        ]);
        for (const id of credited) {
          shares.set(id, (shares.get(id) ?? 0) + (split.get(`ad:${id}`) ?? 0));
        }
      }
    }
  }
  return shares;
}
