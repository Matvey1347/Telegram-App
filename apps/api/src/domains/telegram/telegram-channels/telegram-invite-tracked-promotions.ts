import type { PrismaService } from '../../../prisma/prisma.service';

/** Cross-promotion targets are JSON, not a Prisma relation. Keep the lookup
 * workspace scoped and use the targets GIN index for single-channel sync. */
export async function loadTrackedPromotionLinks(
  prisma: PrismaService,
  workspaceId: string,
  channelId?: string,
) {
  const plans = await prisma.crossPromotionPlan.findMany({
    where: {
      workspaceId,
      OR: [
        { status: { in: ['ACTIVE', 'SCHEDULED', 'RESCHEDULING', 'COMPLETED'] } },
        { status: 'DRAFT', scheduledAt: { lte: new Date() }, NOT: { baselineTargetCounters: { equals: [] } } },
      ],
      ...(channelId ? { targets: { array_contains: [{ telegramChannelId: channelId }] } } : {}),
    },
    select: { targets: true },
  });
  const byChannel = new Map<string, Set<string>>();
  for (const { targets } of plans) {
    if (!Array.isArray(targets)) continue;
    for (const target of targets) {
      if (!target || typeof target !== 'object' || Array.isArray(target)) continue;
      const { telegramChannelId, inviteLinkId } = target;
      if (typeof telegramChannelId !== 'string' || typeof inviteLinkId !== 'string' ||
        (channelId && telegramChannelId !== channelId)) continue;
      const ids = byChannel.get(telegramChannelId) ?? new Set<string>();
      ids.add(inviteLinkId);
      byChannel.set(telegramChannelId, ids);
    }
  }
  return byChannel;
}
