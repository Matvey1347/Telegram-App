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
  scheduledAt?: Date | string | null;
};

const SAMPLE_LAG_MS = 30 * 3_600_000;
const SNAPSHOT_CAP = 5000;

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
          take: SNAPSHOT_CAP,
          select: { inviteLinkId: true, syncedAt: true, joinedCount: true, requestedCount: true },
        })
      : Promise.resolve(
          [] as Array<{ inviteLinkId: string; syncedAt: Date; joinedCount: number; requestedCount: number }>,
        ),
  ]);
  // A capped history may have lost a link's earliest rows: historical values
  // are then unknown, never guessed.
  const truncated = snapshots.length >= SNAPSHOT_CAP;
  const linkById = new Map(links.map((link) => [link.id, link]));
  for (const plan of plans) {
    const ids = linkIdsByPlan.get(plan.id);
    if (!ids) continue;
    const baselines = new Map(
      rows(plan.baselineTargetCounters).map((row) => [row.inviteLinkId, row]));
    const boundary = plan.trackingEndsAt
      ? new Date(plan.trackingEndsAt).getTime() : null;
    const startMs = plan.scheduledAt ? new Date(plan.scheduledAt).getTime() : 0;
    let requests: number | null = 0;
    let joined: number | null = 0;
    for (const id of ids) {
      const link = linkById.get(id);
      const base = baselines.get(id);
      // A metric is shown only when every target observed it: a partial sum
      // would look complete.
      if (!link) { requests = null; joined = null; break; }
      const endMs = boundary ?? 0;
      const ended = boundary != null && boundary <= Date.now();
      const own = ended ? snapshots.filter((snap) => snap.inviteLinkId === id) : [];
      if (requests != null) {
        let peak: number | null = null;
        if (link.requestedObserved !== false && link.requestedObservedAt) {
          if (!ended) peak = observedRequestPeak(peaks.get(id), link.requestedCount);
          else if (!truncated) {
            // Bound to the plan's own interval: later campaigns on a reused
            // link must not change a finished VP.
            const seen = own
              .filter((snap) => snap.syncedAt.getTime() >= startMs
                && snap.syncedAt.getTime() <= endMs + SAMPLE_LAG_MS)
              .flatMap((snap) => (snap.requestedCount == null ? [] : [snap.requestedCount]));
            peak = seen.length ? Math.max(...seen) : null;
          }
        }
        requests = peak == null ? null
          : requests + Math.max(0, peak - Number(base?.requestedCount ?? 0));
      }
      if (joined != null) {
        let value: number | null = link.joinedObserved !== false && link.joinedObservedAt
          ? link.joinedCount : null;
        if (value != null && ended) {
          // Historical plan: only a snapshot around its own end is valid; the
          // live counter also contains later campaigns on the same link.
          const atEnd = truncated ? undefined : own
            .filter((snap) => snap.syncedAt.getTime() >= endMs
              && snap.syncedAt.getTime() <= endMs + SAMPLE_LAG_MS)
            .sort((a, b) => a.syncedAt.getTime() - b.syncedAt.getTime())[0]
            ?? own.find((snap) => snap.syncedAt.getTime() <= endMs);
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
