import { ConflictException } from '@nestjs/common';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';

export async function rollbackDeletionWhere(
  prisma: PrismaService,
  remoteDeletion: TelegramManagedPostRemoteDeletionService,
  post: {
    id: string;
    workspaceId: string;
    telegramChannelId: string;
    status: TelegramManagedPostStatus;
    deliveryClaimOwner: string | null;
    updatedAt: Date;
    telegramRemoteStatus: TelegramManagedPostRemoteStatus;
    telegramMessageIds: string[];
    telegramScheduledMessageIds: string[];
  },
) {
  const {
    status,
    telegramMessageIds,
    telegramScheduledMessageIds,
    telegramRemoteStatus,
  } = post;
  if (status === 'PUBLISHING' || telegramRemoteStatus === 'UNKNOWN') {
    throw new ConflictException(
      'Telegram publication outcome requires reconciliation',
    );
  }

  const identity = {
    telegramMessageIds: { equals: telegramMessageIds },
    telegramScheduledMessageIds: { equals: telegramScheduledMessageIds },
  };
  if (status === 'PUBLISHED' || telegramMessageIds.length) {
    if (post.deliveryClaimOwner) {
      throw new ConflictException(
        'Telegram publication outcome requires reconciliation',
      );
    }
    if (telegramRemoteStatus === 'AUTO_DELETED') {
      return { ...identity, status, telegramRemoteStatus };
    }
    if (
      !telegramMessageIds.length ||
      telegramMessageIds.some(
        (id) => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)),
      )
    ) {
      throw new ConflictException(
        'Telegram publication identity requires reconciliation',
      );
    }
    const overlap = await prisma.telegramManagedPost.findFirst({
      where: {
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
        id: { not: post.id },
        telegramMessageIds: { hasSome: telegramMessageIds },
      },
      select: { id: true },
    });
    if (overlap)
      throw new ConflictException(
        'Telegram message IDs are shared by multiple posts',
      );
    const { results } = await remoteDeletion.deletePublishedManagedPosts({
      workspaceId: post.workspaceId,
      managedPostIds: [post.id],
      expectedVersion: { postId: post.id, updatedAt: post.updatedAt },
    });
    if (
      !results.some((result) => result.postId === post.id && result.success)
    ) {
      throw new ConflictException('Telegram deletion could not be confirmed');
    }
    return {
      ...identity,
      status: 'PUBLISHED' as const,
      telegramRemoteStatus: 'AUTO_DELETED' as const,
    };
  }

  if (status !== 'SCHEDULED' && telegramScheduledMessageIds.length) {
    throw new ConflictException('Telegram schedule requires reconciliation');
  }
  return { ...identity, status, telegramRemoteStatus };
}
