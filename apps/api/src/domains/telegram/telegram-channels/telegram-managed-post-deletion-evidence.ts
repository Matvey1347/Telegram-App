import type { Prisma, TelegramSourceType } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { FOLDER_NATIVE_CANCEL_PREFIX } from './telegram-managed-post-native-cancellation-proof';

type DeletionSnapshot = {
  id: string;
  telegramChannelId: string;
  sourceId: string | null;
  sourceType: TelegramSourceType | null;
  nativeTelegramChatId: string | null;
  nativeTelegramUserId: string | null;
  deliveryClaimOwner: string | null;
  scheduledAt: Date | null;
  scheduleMode: string | null;
  telegramMessageIds: string[];
  telegramScheduledMessageIds: string[];
};

/** Retain positive exact remote deletion evidence, including a late ACK,
 * without allowing an outdated snapshot to overwrite a different identity. */
export async function projectExactManagedDeletionEvidence(
  prisma: PrismaService,
  workspaceId: string,
  posts: DeletionSnapshot[],
  data: Prisma.TelegramManagedPostUpdateManyMutationInput,
) {
  const confirmed = new Set<string>();
  for (const native of [true, false]) {
    const group = posts
      .filter((post) => (post.scheduleMode === 'TELEGRAM_NATIVE') === native)
      .map(
        (post) =>
          ({
            id: post.id,
            workspaceId,
            telegramChannelId: post.telegramChannelId,
            sourceId: post.sourceId,
            sourceType: post.sourceType,
            nativeTelegramChatId: post.nativeTelegramChatId,
            nativeTelegramUserId: post.nativeTelegramUserId,
            scheduledAt: post.scheduledAt,
            telegramMessageIds: { equals: post.telegramMessageIds },
            telegramScheduledMessageIds: {
              equals: post.telegramScheduledMessageIds,
            },
            ...(post.nativeTelegramChatId && {
              telegramChannel: {
                is: { telegramChatId: post.nativeTelegramChatId },
              },
            }),
            ...(post.telegramMessageIds.length &&
              post.deliveryClaimOwner?.startsWith(
                FOLDER_NATIVE_CANCEL_PREFIX,
              ) && {
                deliveryClaimOwner: post.deliveryClaimOwner,
                nativeCancellationEvidence: {
                  is: {
                    claimOwner: post.deliveryClaimOwner,
                    publishedMessageIds: { equals: post.telegramMessageIds },
                  },
                },
              }),
          }) satisfies Prisma.TelegramManagedPostWhereInput,
      );
    for (let offset = 0; offset < group.length; offset += 100) {
      const batch = group.slice(offset, offset + 100);
      const projected = await prisma.telegramManagedPost.updateManyAndReturn({
        where: { OR: batch, telegramRemoteStatus: { not: 'AUTO_DELETED' } },
        data: {
          ...data,
          ...(native && {
            deliveryClaimOwner: null,
            deliveryClaimExpiresAt: null,
          }),
        },
        select: { id: true },
      });
      for (const { id } of projected) confirmed.add(id);
      const missing = batch.filter(({ id }) => !confirmed.has(id));
      if (missing.length) {
        const previous = await prisma.telegramManagedPost.findMany({
          where: { OR: missing, telegramRemoteStatus: 'AUTO_DELETED' },
          select: { id: true },
        });
        for (const { id } of previous) confirmed.add(id);
      }
    }
  }
  return confirmed;
}
