import type { TelegramManagedPostLinkSource } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { findProtectedNativePublicationAliases } from './telegram-managed-post-ownership';

export type ManagedPostIdentityRecoveryClaim = { owner: string; signal: AbortSignal };

export type ManagedPostIdentitySnapshot = {
  id: string;
  workspaceId?: string;
  telegramChannelId?: string;
  telegramLinkSource: TelegramManagedPostLinkSource;
  telegramMessageIds: string[];
  telegramScheduledMessageIds: string[];
};

export async function updateManagedPostIdentityIfUnchanged(
  prisma: PrismaService | undefined,
  post: ManagedPostIdentitySnapshot,
  data: Record<string, unknown>,
  targetDelegate?: unknown,
  recoveryClaim?: ManagedPostIdentityRecoveryClaim,
) {
  if (!prisma) return false;
  const nextIds = data.telegramMessageIds;
  if (
    post.workspaceId &&
    post.telegramChannelId &&
    Array.isArray(nextIds) &&
    nextIds.every((id): id is string => typeof id === 'string') &&
    nextIds.length &&
    JSON.stringify(nextIds) !== JSON.stringify(post.telegramMessageIds)
  ) {
    const owned = await findProtectedNativePublicationAliases(
      prisma,
      post.workspaceId,
      [
        {
          id: post.id,
          telegramChannelId: post.telegramChannelId,
          telegramMessageIds: nextIds,
        },
      ],
    );
    if (owned.size) return false;
  }
  const delegate = (targetDelegate ??
    prisma.telegramManagedPost) as unknown as {
    updateMany?: (args: Record<string, unknown>) => Promise<{ count: number }>;
    update: (args: Record<string, unknown>) => Promise<unknown>;
  };
  recoveryClaim?.signal.throwIfAborted();
  if (delegate.updateMany) {
    const result = await delegate.updateMany({
      where: {
        id: post.id,
        nativeScheduleLineageRequired: false,
        ...(data.status === 'PUBLISHED'
          ? { sendOperations: { none: { status: { not: 'ACKED' } } } }
          : {}),
        ...(recoveryClaim ? {
          status: 'PUBLISHING',
          deliveryClaimOwner: recoveryClaim.owner,
          deliveryClaimExpiresAt: { gt: new Date() },
        } : {}),
        telegramLinkSource: post.telegramLinkSource,
        telegramMessageIds: { equals: post.telegramMessageIds },
        telegramScheduledMessageIds: {
          equals: post.telegramScheduledMessageIds,
        },
      },
      data,
    });
    return result.count === 1;
  }
  if (recoveryClaim) return false;
  await delegate.update({ where: { id: post.id }, data });
  return true;
}
