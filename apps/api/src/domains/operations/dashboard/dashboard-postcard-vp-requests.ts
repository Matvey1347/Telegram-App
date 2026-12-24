import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * VP join requests per channel from VP-plan (folder) participant counters:
 * for every folder overlapping the period, requestedEnd - requestedStart of the
 * participant invite link. A channel with no usable counter pair stays absent
 * (unknown, not zero).
 */
export async function readVpPlanRequests(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
): Promise<Map<string, number>> {
  const requests = new Map<string, number>();
  if (!channelIds.length) return requests;
  const rows = await prisma.mutualPromotionFolderParticipant.findMany({
    where: {
      workspaceId,
      telegramChannelId: { in: channelIds },
      inviteRequestedAtStart: { not: null },
      inviteRequestedAtEnd: { not: null },
      folder: { startsAt: { lte: to }, endsAt: { gte: from } },
    },
    select: {
      telegramChannelId: true,
      inviteRequestedAtStart: true,
      inviteRequestedAtEnd: true,
    },
  });
  for (const row of rows) {
    const delta = Math.max(
      0,
      (row.inviteRequestedAtEnd ?? 0) - (row.inviteRequestedAtStart ?? 0),
    );
    requests.set(
      row.telegramChannelId,
      (requests.get(row.telegramChannelId) ?? 0) + delta,
    );
  }
  return requests;
}
