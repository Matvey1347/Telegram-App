import type { PrismaService } from '../../../prisma/prisma.service';
import { comparisonInstantRange, completedComparisonEnd, type ComparisonRange } from './dashboard-comparison-period';
import { dashboardWallClock } from './dashboard-ad-sale-recognition';
import { calculatePostcardResult } from './dashboard-postcard-result';

type Target = { telegramChannelId?: string; inviteLinkId?: string };
type Placement = { telegramChannelId?: string; managedPostId?: string };
const DAY = 86_400_000;
const day = (value: Date) => value.toISOString().slice(0, 10);

/** Read only evidence belonging to this workspace and the two selected channels. */
export async function readPostcardResult(
  prisma: PrismaService, workspaceId: string, channelIds: string[],
  range: ComparisonRange, now: Date, timezone: string,
) {
  const wallNow = dashboardWallClock(now, timezone);
  const end = completedComparisonEnd(range, wallNow);
  const instant = comparisonInstantRange(range, timezone, now);
  const to = new Date(Math.min(+instant.to, +now));
  const [points, plans, participants] = await Promise.all([
    prisma.telegramChannelStatsPoint.findMany({
      where: { workspaceId, telegramChannelId: { in: channelIds }, metric: 'followers_graph', seriesLabel: { equals: 'Left', mode: 'insensitive' }, date: { gte: range.from, lte: end } },
      select: { telegramChannelId: true, date: true, value: true },
    }),
    prisma.crossPromotionPlan.findMany({
      where: { workspaceId, kind: 'DIRECT_MUTUAL', status: { in: ['SCHEDULED', 'RESCHEDULING', 'ACTIVE', 'COMPLETED'] }, scheduledAt: { gte: instant.from, lte: to } },
      select: { id: true, scheduledAt: true, targets: true, placementPostIds: true },
    }),
    prisma.mutualPromotionFolderParticipant.findMany({
      where: { workspaceId, telegramChannelId: { in: channelIds }, folder: { startsAt: { gte: instant.from, lte: to }, posts: { some: { deliveries: { some: { publishedAt: { not: null, lte: to } } } } } } },
      select: { folderId: true, inviteLinkId: true, telegramChannelId: true, folder: { select: { startsAt: true, posts: { select: { deliveries: { where: { publishedAt: { not: null, lte: to } }, select: { telegramChannelId: true } } } } } } },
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
    where: { workspaceId, id: { in: postIds }, publishedAt: { not: null, lte: to } }, select: { id: true },
  }) : [];
  const publishedIds = new Set(published.map(({ id }) => id));
  const groups = plans.flatMap((plan) => {
    const placements = Array.isArray(plan.placementPostIds) ? plan.placementPostIds as Placement[] : [];
    const targets = Array.isArray(plan.targets) ? plan.targets as Target[] : [];
    const links = targets.filter((target) => target.telegramChannelId && channelIds.includes(target.telegramChannelId) && placements.some((post) => post.managedPostId && publishedIds.has(post.managedPostId) && post.telegramChannelId !== target.telegramChannelId)).map((target) => target.inviteLinkId ?? `missing:${plan.id}:${target.telegramChannelId}`);
    return links.length ? [{ id: plan.id, date: day(plan.scheduledAt), links }] : [];
  });
  for (const participant of participants) {
    if (!participant.folder.posts.some((post) => post.deliveries.some((delivery) => delivery.telegramChannelId !== participant.telegramChannelId))) continue;
    const date = day(participant.folder.startsAt);
    const group = groups.find((item) => item.id === participant.folderId);
    if (group) group.links.push(participant.inviteLinkId);
    else groups.push({ id: participant.folderId, date, links: [participant.inviteLinkId] });
  }
  const ids = [...new Set(groups.flatMap((group) => group.links))];
  const links = await prisma.telegramInviteLink.findMany({
    where: { workspaceId, telegramChannelId: { in: channelIds }, id: { in: ids } },
    select: { id: true, requestedCount: true, requestedObserved: true, requestedObservedAt: true },
  });
  const byId = new Map(links.map((link) => [link.id, link]));
  const counters = ids.map((id) => ({ id, requests: byId.get(id)?.requestedObserved && byId.get(id)?.requestedObservedAt ? byId.get(id)!.requestedCount : null }));
  const result = calculatePostcardResult({ links: counters, departures: observedDays ? departures : null, complete: observedDays === expectedDays && expectedDays > 0 && range.to <= wallNow });
  const observations = links.flatMap((link) => link.requestedObserved && link.requestedObservedAt ? [link.requestedObservedAt.toISOString()] : []).sort();
  return {
    ...result, availableFrom, observedDays, expectedDays, through: availableThrough,
    observedFrom: observations[0] ?? null, observedTo: observations.at(-1) ?? null,
    promotions: groups.map((group) => ({ id: group.id, date: group.date, requests: calculatePostcardResult({ links: [...new Set(group.links)].map((id) => counters.find((counter) => counter.id === id) ?? { id, requests: null }), departures: null, complete: false }).requests })),
  };
}
