import type { PrismaService } from '../../prisma/prisma.service';

/** One compact history aggregation for the displayed promotion links. A null
 * maximum means no pending-request observation, not zero requests. */
export async function loadPromotionInviteLinkPeaks(
  prisma: PrismaService,
  workspaceId: string,
  linkIds: string[],
) {
  if (!linkIds.length) return new Map<string, number | null>();
  const peaks = await prisma.telegramInviteLinkSnapshot.groupBy({
    by: ['inviteLinkId'],
    where: { workspaceId, inviteLinkId: { in: [...new Set(linkIds)] } },
    _max: { requestedCount: true },
  });
  return new Map(peaks.map((peak) => [peak.inviteLinkId, peak._max.requestedCount]));
}

export function observedRequestPeak(history: number | null | undefined, current: number | null) {
  if (history == null) return current;
  if (current == null) return history;
  return Math.max(history, current);
}
