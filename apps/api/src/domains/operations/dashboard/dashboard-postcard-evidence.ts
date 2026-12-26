import type { DashboardPostcardEvidence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelTrafficAttributionService } from '../../telegram/telegram-channels/telegram-channel-traffic-attribution.service';
import { telegramAiPostingPostcardProfile } from '../../telegram/telegram-channels/telegram-channel-postcard-profile';
import {
  comparisonDate,
  comparisonInstantRange,
  type ComparisonRange,
} from './dashboard-comparison-period';
import { dashboardWallClock } from './dashboard-ad-sale-recognition';
import { postcardVpFunnel } from './dashboard-postcard-funnel';
import { readVpViewsByChannel } from './dashboard-vp-period-views';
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
  timezone = 'UTC',
  departures?: ReadonlyMap<string, number | null>,
  strictRequests = false,
) {
  const ids = channels.map(({ id }) => id);
  const calendarNow = dashboardWallClock(now, timezone);
  const ranges = [selected];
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
        ? await readVpViewsByChannel(prisma, workspaceId, ids, from, to, now)
        : undefined;
    const planRequests =
      ids.length && isValid && !strictRequests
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
        const vp = vpViews?.get(id);
        const views = vp?.views ?? null;
        const partialViews = vp != null && vp.postsCounted !== vp.postsTotal;
        return {
          id,
          title,
          isPostcard: Boolean(telegramAiPostingPostcardProfile(title)),
          startSubscribers,
          endSubscribers,
          botJoined: source('BOT', 'joined'),
          departures: departures?.get(id) ?? null,
          botLeft: source('BOT', 'departures'),
          vpJoined,
          vpLeft,
          vpRequests,
          vpViews: views,
          vpViewsPostsCounted: vp?.postsCounted ?? null,
          vpViewsPostsTotal: vp?.postsTotal ?? null,
          vpViewsEstimated: vp?.estimated ?? false,
          funnel: postcardVpFunnel({
            startSubscribers,
            endSubscribers,
            vpJoined,
            vpLeft,
            vpRequests,
            // A ratio to a partial sum would overstate the conversion.
            vpViews: partialViews ? null : views,
          }),
        };
      }),
    });
  }
  return { selected: evidence[0] };
}
