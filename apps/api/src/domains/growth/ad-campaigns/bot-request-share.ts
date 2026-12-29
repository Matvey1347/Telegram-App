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
 * A bot link collects applications (pending and approved) from every source.
 * Attached to an ad as an ordinary link it is still not the ad's own: its
 * counters reach the ad only through the reach split below, so callers count
 * own requests and joins without it.
 */
export function withoutBotLinks<T extends { id: string }>(
  links: T[],
  botLinkIds: ReadonlySet<string> | undefined,
): T[] {
  return botLinkIds?.size
    ? links.filter((link) => !botLinkIds.has(link.id))
    : links;
}

export type BotRequestShares = {
  /** Bot requests credited to a campaign; absent when its channel has no bot link. */
  shares: Map<string, number>;
  /** Every bot link of the channels of the requested campaigns. */
  botLinkIds: Set<string>;
};

/**
 * Bot requests credited to each campaign. The bot links of a channel are its
 * own bot link (`TelegramChannel.botInviteLinkId`, the same rule the dashboard
 * uses) and the links of legacy `AdCampaignBotInviteLink` rows. The windows of
 * all ads of the channel are merged into periods; the requests that came
 * through the bot links in a period (the same snapshot reader the dashboard
 * uses) are split by reach between ALL sources live in that period: every ad
 * (post views) and every published VP delivery (post views). Ads of other
 * periods and ads that have not started yet do not take part. One shared
 * formula for list, detail and creative verdicts; a share does not depend on
 * which ads of the period were requested. `botLinkIds` lets the callers keep
 * those links out of the ads' own counters (`withoutBotLinks`).
 *
 * Cost: one read of the channels with their ads, then per channel one read of
 * VP deliveries and one snapshot read per period that holds a requested ad.
 */
export async function campaignBotRequestShares(
  prisma: PrismaService,
  workspaceId: string,
  campaignIds: string[],
  options: { now?: Date; readPeriod?: PeriodReader } = {},
): Promise<BotRequestShares> {

  const shares = new Map<string, number>();
  const botLinkIds = new Set<string>();
  if (!campaignIds.length) return { shares, botLinkIds };
  const now = options.now ?? new Date();
  const readPeriod: PeriodReader =
    options.readPeriod ??
    ((ws, ids, from, to) =>
      readInviteLinkPeriodActivity(prisma, ws, ids, from, to));
  const channels = await prisma.telegramChannel.findMany({
    where: { workspaceId, adCampaigns: { some: { id: { in: campaignIds } } } },

    select: {
      id: true,
      botInviteLinkId: true,
      adCampaigns: {
        where: { workspaceId },
        select: {
          id: true,
          excludeFromAnalytics: true,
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
  for (const channel of channels) {
    const linkIds = [
      ...new Set([
        ...(channel.botInviteLinkId ? [channel.botInviteLinkId] : []),
        ...channel.adCampaigns.flatMap((ad) =>
          ad.botInviteLinks.map((link) => link.inviteLinkId),
        ),
      ]),
    ];
    if (!linkIds.length) continue;
    for (const linkId of linkIds) botLinkIds.add(linkId);
    // The app sets placementDate, not startedAt. An ad that has not started
    // yet is not a source, whatever its planned end.
    const ads = channel.adCampaigns
      .filter((ad) => !ad.excludeFromAnalytics)
      .map((ad) => ({
        id: ad.id,
        reach: ad.sourcePostViews,
        from: ad.startedAt ?? ad.placementDate ?? ad.createdAt,
        to: ad.endedAt && ad.endedAt < now ? ad.endedAt : now,
      }))
      .filter((ad) => ad.from <= ad.to);
    const reachByAd = new Map(ads.map((ad) => [ad.id, ad.reach]));
    const periods = mergePeriods(ads).filter((period) =>
      period.ids.some((id) => wanted.has(id)),
    );
    if (!periods.length) continue;
    // Periods are sorted and disjoint: one read covers them all.
    const deliveries = await prisma.mutualPromotionPostDelivery.findMany({
      where: {
        workspaceId,
        telegramChannelId: channel.id,
        status: 'PUBLISHED',
        publishedAt: {
          gte: periods[0].from,
          lte: periods[periods.length - 1].to,
        },
      },
      select: {
        id: true,
        publishedAt: true,
        managedPost: {
          select: { telegramPost: { select: { viewsCount: true } } },
        },
      },
    });
    for (const period of periods) {
      const activity = await readPeriod(
        workspaceId,
        linkIds,
        period.from,
        period.to,
      );
      const total = (activity ?? []).reduce(
        (sum, item) => sum + Number(item.requests ?? 0),
        0,
      );
      const split = splitBotRequestsByReach(total, [
        ...period.ids.map((id) => ({ id: `ad:${id}`, reach: reachByAd.get(id) })),
        ...deliveries
          .filter(
            (delivery) =>
              delivery.publishedAt &&
              delivery.publishedAt >= period.from &&
              delivery.publishedAt <= period.to,
          )
          .map((delivery) => ({
            id: `vp:${delivery.id}`,
            reach: delivery.managedPost?.telegramPost?.viewsCount,
          })),
      ]);
      for (const id of period.ids) {
        if (wanted.has(id)) shares.set(id, split.get(`ad:${id}`) ?? 0);
      }
    }
  }
  return { shares, botLinkIds };
}
