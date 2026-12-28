import type { TelegramPendingJoinRequestsCount } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

export function observedPendingJoinRequests(channel: {
  pendingJoinRequestsCount?: TelegramPendingJoinRequestsCount;
  pendingJoinRequestsVerified?: boolean;
}): TelegramPendingJoinRequestsCount {
  const count = channel.pendingJoinRequestsCount ?? null;
  // Only legacy zeroes are ambiguous. Existing positive values remain visible.
  return count === 0 && !channel.pendingJoinRequestsVerified ? null : count;
}

/** Stores a live queue size Telegram returned; an unread count keeps the stored one. True when the channel changed. */
export async function savePendingJoinRequests(
  prisma: Pick<PrismaService, 'telegramChannel'>,
  workspaceId: string,
  channelId: string,
  count: number | null | undefined,
) {
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return false;
  const updated = await prisma.telegramChannel.updateMany({
    where: {
      id: channelId,
      workspaceId,
      OR: [
        { pendingJoinRequestsVerified: false },
        { pendingJoinRequestsCount: { not: count } },
      ],
    },
    data: { pendingJoinRequestsCount: count, pendingJoinRequestsVerified: true },
  });
  return (updated?.count ?? 0) > 0;
}
