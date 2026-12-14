import type { PrismaService } from '../../../prisma/prisma.service';
import {
  loadPromotionInviteLinkPeaks,
  observedRequestPeak,
} from '../../growth/promotion-invite-link-peaks';

export type CalendarVpInflow = { requests: number | null; joined: number | null };

type PlanTargets = {
  id: string;
  targets: unknown;
  baselineTargetCounters: unknown;
  trackingEndsAt?: Date | string | null;
};

const SAMPLE_LAG_MS = 30 * 3_600_000;

const MAX_LINKS = 500;

function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> =>
        !!item && typeof item === 'object' && !Array.isArray(item))
    : [];
}

/**
 * Reads observed invite-link counters of the displayed plans in one query.
 * A value is returned only for observed counters; unobserved ones stay null so
 * the calendar shows nothing instead of a misleading zero. When the batch is
 * larger than the budget no inflow is reported (never a partial sum).
 */
export async function readCalendarVpInflow(
  prisma: PrismaService,
  workspaceId: string,
  plans: PlanTargets[],
): Promise<Map<string, CalendarVpInflow>> {
  const linkIdsByPlan = new Map<string, string[]>();
  for (const plan of plans) {
    const ids = rows(plan.targets).flatMap((target) =>
      typeof target.inviteLinkId === 'string' ? [target.inviteLinkId] : []);
    if (ids.length) linkIdsByPlan.set(plan.id, [...new Set(ids)]);
  }
  const linkIds = [...new Set([...linkIdsByPlan.values()].flat())];
  const result = new Map<string, CalendarVpInflow>();
  if (!linkIds.length || linkIds.length > MAX_LINKS) return result;
  const boundaries = plans.flatMap((plan) =>
    plan.trackingEndsAt ? [new Date(plan.trackingEndsAt).getTime()] : []);
  const [links, peaks, snapshots] = await Promise.all([
    prisma.telegramInviteLink.findMany({
      where: { workspaceId, id: { in: linkIds } },
      select: {
        id: true,
        joinedCount: true,
        requestedCount: true,
        joinedObserved: true,
        requestedObserved: true,
        joinedObservedAt: true,
        requestedObservedAt: true,
      },
    }),
    loadPromotionInviteLinkPeaks(prisma, workspaceId, linkIds),
    boundaries.length
      ? prisma.telegramInviteLinkSnapshot.findMany({
          where: {
            workspaceId,
            inviteLinkId: { in: linkIds },
            syncedAt: { lte: new Date(Math.max(...boundaries) + SAMPLE_LAG_MS) },
          },
          orderBy: { syncedAt: 'desc' },
          take: 5000,
          select: { inviteLinkId: true, syncedAt: true, joinedCount: true },
        })
      : Promise.resolve(
          [] as Array<{ inviteLinkId: string; syncedAt: Date; joinedCount: number }>,
        ),
  ]);
  const linkById = new Map(links.map((link) => [link.id, link]));
  for (const plan of plans) {
    const ids = linkIdsByPlan.get(plan.id);
    if (!ids) continue;
    const baselines = new Map(
      rows(plan.baselineTargetCounters).map((row) => [row.inviteLinkId, row]));
    const boundary = plan.trackingEndsAt
      ? new Date(plan.trackingEndsAt).getTime() : null;
    let requests: number | null = 0;
    let joined: number | null = 0;
    for (const id of ids) {
      const link = linkById.get(id);
      const base = baselines.get(id);
      // A metric is shown only when every target observed it: a partial sum
      // would look complete.
      if (!link) { requests = null; joined = null; break; }
      if (requests != null) {
        const peak = link.requestedObserved !== false && link.requestedObservedAt
          ? observedRequestPeak(peaks.get(id), link.requestedCount) : null;
        requests = peak == null ? null
          : requests + Math.max(0, peak - Number(base?.requestedCount ?? 0));
      }
      if (joined != null) {
        let value: number | null = link.joinedObserved !== false && link.joinedObservedAt
          ? link.joinedCount : null;
        if (value != null && boundary != null && boundary <= Date.now()) {
          // Historical plan: only a snapshot around its own end is valid; the
          // live counter also contains later campaigns on the same link.
          const own = snapshots.filter((snap) => snap.inviteLinkId === id);
          const atEnd = own
            .filter((snap) => snap.syncedAt.getTime() >= boundary
              && snap.syncedAt.getTime() <= boundary + SAMPLE_LAG_MS)
            .sort((a, b) => a.syncedAt.getTime() - b.syncedAt.getTime())[0]
            ?? own.find((snap) => snap.syncedAt.getTime() <= boundary);
          value = atEnd ? atEnd.joinedCount : null;
        }
        joined = value == null ? null
          : joined + Math.max(0, value - Number(base?.joinedCount ?? 0));
      }
    }
    if (requests != null || joined != null) result.set(plan.id, { requests, joined });
  }
  return result;
}
