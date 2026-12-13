import type { PrismaService } from '../../../prisma/prisma.service';

export type CalendarVpInflow = { requests: number | null; joined: number | null };

type PlanTargets = {
  id: string;
  targets: unknown;
  baselineTargetCounters: unknown;
};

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
  const links = await prisma.telegramInviteLink.findMany({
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
  });
  const linkById = new Map(links.map((link) => [link.id, link]));
  for (const plan of plans) {
    const ids = linkIdsByPlan.get(plan.id);
    if (!ids) continue;
    const baselines = new Map(
      rows(plan.baselineTargetCounters).map((row) => [row.inviteLinkId, row]));
    let requests: number | null = null;
    let joined: number | null = null;
    for (const id of ids) {
      const link = linkById.get(id);
      const base = baselines.get(id);
      if (!link) continue;
      if (link.requestedObserved !== false && link.requestedObservedAt)
        requests = (requests ?? 0) + Math.max(0,
          link.requestedCount - Number(base?.requestedCount ?? 0));
      if (link.joinedObserved !== false && link.joinedObservedAt)
        joined = (joined ?? 0) + Math.max(0,
          link.joinedCount - Number(base?.joinedCount ?? 0));
    }
    if (requests != null || joined != null) result.set(plan.id, { requests, joined });
  }
  return result;
}
