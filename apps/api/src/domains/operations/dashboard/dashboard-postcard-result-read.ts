import type { PrismaService } from '../../../prisma/prisma.service';
import { comparisonInstantRange, completedComparisonEnd, type ComparisonRange } from './dashboard-comparison-period';
import { dashboardWallClock } from './dashboard-ad-sale-recognition';
import { calculatePostcardResult } from './dashboard-postcard-result';

type Target = { telegramChannelId?: string; inviteLinkId?: string };
type Placement = { telegramChannelId?: string; managedPostId?: string };
type PartnerPlacement = { scheduledAt?: string };
type PartnerPost = { partnerPlacements?: PartnerPlacement[]; partnerPublications?: Array<{ target?: Target; placements?: PartnerPlacement[] }> };
const DAY = 86_400_000;
const day = (value: Date) => value.toISOString().slice(0, 10);

/** Read only evidence belonging to this workspace and the two selected channels. */
export async function readPostcardResult(
  prisma: PrismaService, workspaceId: string, channelIds: string[],
  range: ComparisonRange, now: Date, timezone: string,
) {
  const wallNow = dashboardWallClock(now, timezone);
  const end = completedComparisonEnd(range, wallNow);
  const instant = comparisonInstantRange({ from: range.from, to: end }, timezone, now);
  const to = instant.to;
  const localDay = (value: Date) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
  const [points, plans, participants] = await Promise.all([
    prisma.telegramChannelStatsPoint.findMany({
      where: { workspaceId, telegramChannelId: { in: channelIds }, metric: 'followers_graph', seriesLabel: { equals: 'Left', mode: 'insensitive' }, date: { gte: range.from, lte: end } },
      select: { telegramChannelId: true, date: true, value: true },
    }),
    prisma.crossPromotionPlan.findMany({
      where: { workspaceId, kind: 'DIRECT_MUTUAL', status: { in: ['SCHEDULED', 'RESCHEDULING', 'ACTIVE', 'COMPLETED'] }, scheduledAt: { lte: to } },
      select: { id: true, scheduledAt: true, targets: true, placementPostIds: true, publicationPost: true },
    }),
    prisma.mutualPromotionFolderParticipant.findMany({
      where: { workspaceId, telegramChannelId: { in: channelIds }, folder: { posts: { some: { deliveries: { some: { publishedAt: { gte: instant.from, lte: to } } } } } } },
      select: { folderId: true, inviteLinkId: true, telegramChannelId: true, folder: { select: { posts: { select: { deliveries: { where: { publishedAt: { gte: instant.from, lte: to } }, select: { telegramChannelId: true, publishedAt: true } } } } } } },
    }),
  ]);
  const daily = new Map<string, number>();
  for (const point of points) {
    const key = `${point.telegramChannelId}:${day(point.date)}`;
    daily.set(key, Math.max(daily.get(key) ?? 0, Math.abs(Number(point.value))));
  }
  let departures = 0, observedDays = 0, expectedDays = 0;
  let availableFrom: string | null = null, availableThrough: string | null = null;
  for (let cursor = +range.from; cursor <= +end; cursor += DAY) {
    expectedDays++;
    const date = day(new Date(cursor));
    const values = channelIds.map((id) => daily.get(`${id}:${date}`));
    if (channelIds.length && values.every((value) => value != null)) {
      availableFrom ??= date;
      availableThrough = date;
      observedDays++;
      departures += values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    }
  }
  const posts = plans.flatMap((plan) => Array.isArray(plan.placementPostIds) ? plan.placementPostIds as Placement[] : []);
  const postIds = posts.flatMap((post) => post.managedPostId ? [post.managedPostId] : []);
  const published = postIds.length ? await prisma.telegramManagedPost.findMany({
    where: { workspaceId, id: { in: postIds }, publishedAt: { gte: instant.from, lte: to } }, select: { id: true, publishedAt: true },
  }) : [];
  const publishedDates = new Map(published.flatMap(({ id, publishedAt }) => publishedAt ? [[id, publishedAt] as const] : []));
  const groups = plans.flatMap((plan) => {
    const placements = Array.isArray(plan.placementPostIds) ? plan.placementPostIds as Placement[] : [];
    const targets = Array.isArray(plan.targets) ? plan.targets as Target[] : [];
    const partner = (plan.publicationPost ?? {}) as unknown as PartnerPost;
    const ambiguousSlots = targets.length > 1
      ? [...(partner.partnerPlacements ?? []), ...(partner.partnerPublications ?? []).filter((item) => !item.target).flatMap((item) => item.placements ?? [])]
      : [];
    const ambiguousDates = ambiguousSlots.flatMap((slot) => {
      const date = slot.scheduledAt ? new Date(slot.scheduledAt) : null;
      return date && Number.isFinite(+date) && date >= instant.from && date <= to ? [date] : [];
    });
    const partnerDates = (target: Target) => {
      const slots = partner.partnerPublications?.length
        ? partner.partnerPublications.filter((item) => (!item.target && targets.length === 1) || (item.target?.telegramChannelId === target.telegramChannelId && (!item.target?.inviteLinkId || item.target.inviteLinkId === target.inviteLinkId))).flatMap((item) => item.placements ?? [])
        : targets.length === 1 ? partner.partnerPlacements ?? [] : [];
      return slots.flatMap((slot) => {
        const date = slot.scheduledAt ? new Date(slot.scheduledAt) : null;
        return date && Number.isFinite(+date) && date >= instant.from && date <= to ? [date] : [];
      });
    };
    const relevant = targets.filter((target) => target.telegramChannelId && channelIds.includes(target.telegramChannelId));
    const links = relevant.flatMap((target) => {
      const own = placements.some((post) => post.managedPostId && publishedDates.has(post.managedPostId));
      const attributed = partnerDates(target).length > 0 || placements.some((post) => post.managedPostId && publishedDates.has(post.managedPostId) && post.telegramChannelId !== target.telegramChannelId);
      return attributed ? [target.inviteLinkId ?? `missing:${plan.id}:${target.telegramChannelId}`] : own || ambiguousDates.length ? [`unattributed:${plan.id}:${target.telegramChannelId}:${target.inviteLinkId ?? ''}`] : [];
    });
    const dates = [...placements.flatMap((post) => post.managedPostId && publishedDates.has(post.managedPostId) ? [publishedDates.get(post.managedPostId)!] : []), ...relevant.flatMap(partnerDates), ...ambiguousDates].sort((a, b) => +a - +b);
    return links.length && dates.length ? [{ id: plan.id, date: localDay(dates[0]), links }] : [];
  });
  for (const participant of participants) {
    const deliveries = participant.folder.posts.flatMap((post) => post.deliveries).filter((delivery) => delivery.telegramChannelId !== participant.telegramChannelId && delivery.publishedAt).sort((a, b) => +a.publishedAt! - +b.publishedAt!);
    if (!deliveries.length) continue;
    const date = localDay(deliveries[0].publishedAt!);
    const group = groups.find((item) => item.id === participant.folderId);
    if (group) group.links.push(participant.inviteLinkId);
    else groups.push({ id: participant.folderId, date, links: [participant.inviteLinkId] });
  }
  groups.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const ids = [...new Set(groups.flatMap((group) => group.links))];
  const links = await prisma.telegramInviteLink.findMany({
    where: { workspaceId, telegramChannelId: { in: channelIds }, id: { in: ids } },
    select: { id: true, requestedCount: true, requestedObserved: true, requestedObservedAt: true, joinedCount: true, joinedObserved: true, joinedObservedAt: true, createsJoinRequest: true },
  });
  const byId = new Map(links.map((link) => [link.id, link]));
  const counters = ids.map((id) => ({ id, pending: byId.get(id)?.createsJoinRequest && byId.get(id)?.requestedObserved && byId.get(id)?.requestedObservedAt ? byId.get(id)!.requestedCount : null }));
  // requestedCount is the current pending queue, not all requests received.
  // It can decrease when a user is admitted, so it cannot establish a balance.
  const result = calculatePostcardResult({ links: counters, departures: observedDays ? departures : null, complete: false });
  const joined = ids.map((id) => byId.get(id)).map((link) => link?.createsJoinRequest && link.joinedObserved && link.joinedObservedAt ? link.joinedCount : null);
  const admitted = joined.length && joined.every((count) => count != null) ? joined.reduce<number>((sum, count) => sum + (count ?? 0), 0) : null;
  const observations = links.flatMap((link) => [link.requestedObserved && link.requestedObservedAt ? link.requestedObservedAt.toISOString() : null, link.joinedObserved && link.joinedObservedAt ? link.joinedObservedAt.toISOString() : null].filter((value): value is string => value != null)).sort();
  return {
    ...result, admitted, periodComplete: range.to <= wallNow, coverageComplete: observedDays === expectedDays && expectedDays > 0, availableFrom, observedDays, expectedDays, through: availableThrough,
    observedFrom: observations[0] ?? null, observedTo: observations.at(-1) ?? null,
    promotions: groups.map((group) => {
      const linkIds = [...new Set(group.links)];
      const partial = calculatePostcardResult({ links: linkIds.map((id) => counters.find((counter) => counter.id === id) ?? { id, pending: null }), departures: null, complete: false });
      const shared = linkIds.some((id) => groups.some((other) => other.id !== group.id && other.links.includes(id)));
      return { id: group.id, date: group.date, pending: shared || partial.knownLinks !== partial.totalLinks ? null : partial.pending };
    }),
  };
}
