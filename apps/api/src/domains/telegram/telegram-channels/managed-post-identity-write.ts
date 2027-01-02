import type { TelegramManagedPostLinkSource } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { messageHolder } from './managed-post-identity-match';

export type IdentityWritePost = {
  id: string;
  telegramChannelId: string;
  telegramLinkSource: TelegramManagedPostLinkSource;
  telegramMessageIds: string[];
  telegramScheduledMessageIds: string[];
  status?: string;
  scheduledAt?: Date | null;
  scheduleIntentRevision?: number;
  deleteAfterHours?: number | null;
};

export async function updateIdentityIfUnchanged(
  prisma: PrismaService | undefined,
  post: IdentityWritePost,
  data: Record<string, unknown>,
  targetDelegate?: unknown,
) {
  if (!prisma) return false;
  const delegate = (targetDelegate ??
    prisma.telegramManagedPost) as unknown as {
    updateMany?: (args: Record<string, unknown>) => Promise<{ count: number }>;
    update: (args: Record<string, unknown>) => Promise<unknown>;
    findFirst?: (args: Record<string, unknown>) => Promise<unknown>;
  };
  const taken = ((data.telegramMessageIds ?? []) as string[]).filter(
    (id) => !post.telegramMessageIds.includes(id),
  );
  // Read right before the write: another card may have taken the message since
  // this pass loaded the channel.
  if (
    taken.length &&
    delegate.findFirst &&
    (await messageHolder(
      delegate as never,
      post.telegramChannelId,
      post.id,
      taken,
    ))
  )
    return false;
  if (delegate.updateMany) {
    const result = await delegate.updateMany({
      where: {
        id: post.id,
        ...(post.status === 'SCHEDULED'
          ? {
              status: 'SCHEDULED',
              scheduledAt: post.scheduledAt ?? null,
              deliveryClaimOwner: null,
              ...(post.scheduleIntentRevision !== undefined
                ? { scheduleIntentRevision: post.scheduleIntentRevision }
                : {}),
            }
          : {}),
        // A deletion deadline is only valid for the removal time it was counted from.
        ...('deleteAt' in data && post.deleteAfterHours !== undefined
          ? { deleteAfterHours: post.deleteAfterHours }
          : {}),
        telegramLinkSource: post.telegramLinkSource,
        telegramMessageIds: { equals: post.telegramMessageIds },
        telegramScheduledMessageIds: {
          equals: post.telegramScheduledMessageIds,
        },
      },
      data,
    });
    if (result.count === 0 && post.status === 'SCHEDULED') {
      await delegate.findFirst?.({
        where: { id: post.id },
        select: { status: true, scheduledAt: true, deliveryClaimOwner: true },
      });
    }
    return result.count === 1;
  }
  await delegate.update({ where: { id: post.id }, data });
  return true;
}
