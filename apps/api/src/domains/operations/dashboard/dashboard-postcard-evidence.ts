import type { DashboardPostcardEvidence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelTrafficAttributionService } from '../../telegram/telegram-channels/telegram-channel-traffic-attribution.service';
import { telegramAiPostingPostcardProfile } from '../../telegram/telegram-channels/telegram-channel-postcard-profile';
import {
  comparisonDate,
  comparisonInstantRange,
  comparisonMonthRanges,
  type ComparisonRange,
} from './dashboard-comparison-period';
import { dashboardWallClock } from './dashboard-ad-sale-recognition';
import { postcardVpFunnel } from './dashboard-postcard-funnel';
import { readVpViews } from './dashboard-postcard-vp-views';
import { readVpPlanRequests } from './dashboard-postcard-vp-requests';
import type { DashboardInsightsReadService } from './dashboard-insights-read.service';

type Channel = { id: string; title: string };
const TWO_DAYS = 48 * 60 * 60 * 1000;

export async function readPostcardEvidence(
  prisma: PrismaService,
  traffic: TelegramChannelTrafficAttributionService,
  insights: DashboardInsightsReadService,
  workspaceId: string,
  channels: Channel[],
  selected: ComparisonRange,
  now: Date,
  includeMonths = true,
  timezone = 'UTC',
) {
  const ids = channels.map(({ id }) => id);
  const earliest =
    includeMonths && ids.length
      ? await prisma.telegramChannelAudienceSnapshot.aggregate({
          where: {
            workspaceId,
            telegramChannelId: { in: ids },
            subscribersCount: { not: null },
          },
          _min: { collectedAt: true },
        })
      : null;
  const calendarNow = dashboardWallClock(now, timezone);
  const earliestInstant = earliest?._min.collectedAt;
  const months = comparisonMonthRanges(
    earliestInstant ? dashboardWallClock(earliestInstant, timezone) : null,
    calendarNow,
  );
  const ranges = [selected, ...months];
  const effective = ranges.map(({ from, to }) =>
    comparisonInstantRange(
      { from, to: to < calendarNow ? to : calendarNow },
      timezone,
      now,
    ),
  );
  const valid = effective.filter(({ from, to }) => from <= to);
  // Read source classification once for all periods. A distinct bounded
  // snapshot aggregate per month avoids materializing every history row.
  const activities =
    ids.length && valid.length
      ? await traffic.periodLinkActivities(workspaceId, ids, valid, [
          'BOT',
          'MUTUAL_PROMOTION',
        ])
      : [];
  let validIndex = 0;
  const evidence: DashboardPostcardEvidence[] = [];
  for (const [index, range] of ranges.entries()) {
    const { from, to } = effective[index];
    const isValid = from <= to;
    const changeRows =
      ids.length && isValid
        ? await insights.subscriberChangeForPeriod(workspaceId, from, to, ids)
        : [];
    const vpViews =
      ids.length && isValid
        ? await readVpViews(prisma, workspaceId, ids, from, to)
        : new Map<string, number>();
    const planRequests =
      ids.length && isValid
        ? await readVpPlanRequests(prisma, workspaceId, ids, from, to)
        : new Map<string, number>();
    const links = isValid ? (activities[validIndex++] ?? []) : [];
    evidence.push({
      from: comparisonDate(range.from),
      to: comparisonDate(range.to),
      channels: channels.map(({ id, title }) => {
        const change = changeRows.find((row) => row.telegramChannelId === id);
        // An initial sample during the period cannot stand in for its opening;
        // a measurement more than two days away is stale, not proof of zero.
        const source = (
          kind: 'BOT' | 'MUTUAL_PROMOTION',
          key: 'joined' | 'departures' | 'requests',
        ) => {
          const relevant = links.filter(
            (link) =>
              link.channelId === id &&
              link.kind === kind &&
              (!link.knownCreatedAt || link.knownCreatedAt <= to),
          );
          if (!relevant.length || relevant.some(({ activity }) => !activity))
            return null;
          return relevant.reduce(
            (sum, { activity }) => sum + (activity?.[key] ?? 0),
            0,
          );
        };
        const startSubscribers =
          change && !change.partial && +from - +change.openingAt <= TWO_DAYS
            ? change.opening
            : null;
        const endSubscribers =
          change && +to - +change.closingAt <= TWO_DAYS ? change.closing : null;
        const vpJoined = source('MUTUAL_PROMOTION', 'joined');
        const vpLeft = source('MUTUAL_PROMOTION', 'departures');
        const vpRequests =
          source('MUTUAL_PROMOTION', 'requests') ??
          planRequests.get(id) ??
          null;
        const views = vpViews.get(id) ?? null;
        return {
          id,
          title,
          isPostcard: Boolean(telegramAiPostingPostcardProfile(title)),
          startSubscribers,
          endSubscribers,
          botJoined: source('BOT', 'joined'),
          botLeft: source('BOT', 'departures'),
          vpJoined,
          vpLeft,
          vpRequests,
          vpViews: views,
          funnel: postcardVpFunnel({
            startSubscribers,
            endSubscribers,
            vpJoined,
            vpLeft,
            vpRequests,
            vpViews: views,
          }),
        };
      }),
    });
  }
  return { selected: evidence[0], months: evidence.slice(1) };
}
