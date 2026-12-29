import type { PrismaService } from '../../../prisma/prisma.service';
import { comparisonInstantRange, type ComparisonRange } from './dashboard-comparison-period';
import { calculatePostcardResult } from './dashboard-postcard-result';

type Target = { telegramChannelId?: string; inviteLinkId?: string; publisherChannelId?: string };
type Placement = { managedPostId?: string; telegramChannelId?: string };
type Channel = { id: string; title: string };

/** Read the test's start and observed VP link counters without changing data. */
export async function readPostcardResult(
  prisma: PrismaService, workspaceId: string, channels: Channel[],
  range: ComparisonRange, now: Date, timezone: string,
) {
  const ids = channels.map(({ id }) => id);
  const from = comparisonInstantRange(range, timezone, now).from;
  const closed = range.to < now;
  const end = closed ? comparisonInstantRange(range, timezone, now).to : undefined;
  const [current, snapshots, plans, participants] = await Promise.all([
    prisma.telegramChannel.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, currentSubscribersCount: true } }),
    Promise.all(channels.map(async (channel) => {
      const base = { workspaceId, telegramChannelId: channel.id, subscribersCount: { not: null } };
      const [before, after] = await Promise.all([
        prisma.telegramChannelAudienceSnapshot.findFirst({ where: { ...base, collectedAt: { lte: from } }, orderBy: { collectedAt: 'desc' }, select: { subscribersCount: true, collectedAt: true } }),
        prisma.telegramChannelAudienceSnapshot.findFirst({ where: { ...base, collectedAt: { gte: from, lte: now } }, orderBy: { collectedAt: 'asc' }, select: { subscribersCount: true, collectedAt: true } }),
      ]);
      return !before ? after : !after || +from - +before.collectedAt <= +after.collectedAt - +from ? before : after;
    })),
    prisma.crossPromotionPlan.findMany({ where: { workspaceId, kind: { in: ['DIRECT_MUTUAL', 'OWN_CHANNELS'] }, status: { in: ['SCHEDULED', 'RESCHEDULING', 'ACTIVE', 'COMPLETED'] }, scheduledAt: { gte: from, ...(end ? { lte: end } : {}) } }, select: { id: true, kind: true, scheduledAt: true, publisherChannelIds: true, targets: true, placementPostIds: true } }),
    prisma.mutualPromotionFolderParticipant.findMany({ where: { workspaceId, telegramChannelId: { in: ids }, folder: { status: { in: ['SCHEDULED', 'ACTIVE', 'DELETING', 'COMPLETED'] }, startsAt: { gte: from, ...(end ? { lte: end } : {}) } } }, select: { folderId: true, telegramChannelId: true, inviteLinkId: true, folder: { select: { startsAt: true, posts: { select: { deliveries: { where: { publishedAt: { not: null, lte: now } }, select: { telegramChannelId: true } } } } } } } }),
  ]);
  const postIds = plans.flatMap((plan) => Array.isArray(plan.placementPostIds) ? (plan.placementPostIds as Placement[]).flatMap((post) => post.managedPostId ? [post.managedPostId] : []) : []);
  const published = postIds.length ? await prisma.telegramManagedPost.findMany({ where: { workspaceId, id: { in: postIds }, publishedAt: { not: null, lte: now } }, select: { id: true } }) : [];
  const publishedIds = new Set(published.map(({ id }) => id));
  const groups = plans.flatMap((plan) => {
    const targets = Array.isArray(plan.targets) ? plan.targets as Target[] : [];
    const relevant = targets.filter((target) => target.telegramChannelId && ids.includes(target.telegramChannelId) && (plan.kind !== 'OWN_CHANNELS' || plan.publisherChannelIds.some((publisher) => publisher !== target.telegramChannelId && (!target.publisherChannelId || publisher === target.publisherChannelId))));
    if (!relevant.length) return [];
    const placements = Array.isArray(plan.placementPostIds) ? plan.placementPostIds as Placement[] : [];
    const appeared = relevant.every((target) => placements.some((post) => post.managedPostId && publishedIds.has(post.managedPostId) && (plan.kind !== 'OWN_CHANNELS' || (post.telegramChannelId !== target.telegramChannelId && (!target.publisherChannelId || post.telegramChannelId === target.publisherChannelId)))));
    return [{ id: plan.id, published: plan.scheduledAt <= now && appeared, links: relevant.map((target, index) => target.inviteLinkId ?? `missing:${plan.id}:${index}`) }];
  });
  for (const participant of participants) {
    const appeared = participant.folder.startsAt <= now && participant.folder.posts.some((post) => post.deliveries.some((delivery) => delivery.telegramChannelId !== participant.telegramChannelId));
    const group = groups.find((item) => item.id === participant.folderId);
    if (group) { group.links.push(participant.inviteLinkId); group.published &&= appeared; }
    else groups.push({ id: participant.folderId, published: appeared, links: [participant.inviteLinkId] });
  }
  const linkIds = [...new Set(groups.flatMap((group) => group.links))];
  const links = linkIds.length ? await prisma.telegramInviteLink.findMany({ where: { workspaceId, telegramChannelId: { in: ids }, id: { in: linkIds } }, select: { id: true, createsJoinRequest: true, requestedCount: true, requestedObserved: true, requestedObservedAt: true, telegramCreatedAt: true } }) : [];
  const byId = new Map(links.map((link) => [link.id, link]));
  const oldIds = links.filter((link) => !link.telegramCreatedAt || link.telegramCreatedAt < from).map((link) => link.id);
  const baselines = oldIds.length ? await prisma.telegramInviteLinkSnapshot.findMany({ where: { workspaceId, inviteLinkId: { in: oldIds }, syncedAt: { lte: from }, requestedCount: { not: null } }, orderBy: { syncedAt: 'desc' }, distinct: ['inviteLinkId'], select: { inviteLinkId: true, requestedCount: true } }) : [];
  const before = new Map(baselines.map((snapshot) => [snapshot.inviteLinkId, snapshot.requestedCount]));
  const totals = calculatePostcardResult({ promotions: groups.map((group) => ({ published: group.published, links: group.links.map((id) => {
    const link = byId.get(id);
    return { id, pending: link?.createsJoinRequest && link.requestedObserved && link.requestedObservedAt ? link.requestedCount : null, beforeStart: link?.telegramCreatedAt && link.telegramCreatedAt >= from ? 0 : before.get(id) ?? null };
  }) })) });
  const localDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return {
    startedOn: range.from.toISOString().slice(0, 10),
    channels: channels.map((channel, index) => ({ ...channel, startCount: snapshots[index]?.subscribersCount ?? null, startDate: snapshots[index] ? localDate(snapshots[index]!.collectedAt) : null, currentCount: current.find((item) => item.id === channel.id)?.currentSubscribersCount ?? null })),
    ...totals,
  };
}
