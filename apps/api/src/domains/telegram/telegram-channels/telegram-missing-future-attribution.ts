import type { Prisma } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import { telegramPostsConflict } from './telegram-posts.errors';

/** Attribute every other Telegram ID under the same serializable write transaction. */
export async function assertOtherMessagesOwned(
  tx: Prisma.TransactionClient,
  post: {
    id: string;
    workspaceId: string;
    telegramChannelId: string;
    sourceId: string | null;
  },
  evidence: {
    queuedIds: string[];
    publishedIds: string[];
    publishedMessages: Array<{
      id: string;
      text: string;
      hasMedia: boolean;
      groupedId: string | null;
    }>;
  },
) {
  const refuse = () =>
    telegramPostsConflict(
      'TELEGRAM_POST_MISSING_UNPROVEN',
      'Other Telegram messages could not be attributed safely.',
    );
  const { workspaceId, telegramChannelId } = post;
  if (evidence.queuedIds.length) {
    const owners = await tx.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId,
        telegramScheduledMessageIds: { hasSome: evidence.queuedIds },
      },
      select: {
        id: true,
        origin: true,
        remoteImportKey: true,
        jsonImportKey: true,
        status: true,
        scheduledAt: true,
        scheduleMode: true,
        sourceType: true,
        sourceId: true,
        telegramScheduledMessageIds: true,
      },
    });
    for (const id of evidence.queuedIds) {
      const matches = owners.filter((owner) =>
        owner.telegramScheduledMessageIds.includes(id),
      );
      const owner = matches[0];
      if (
        matches.length !== 1 ||
        owner.id === post.id ||
        owner.origin !== 'SYSTEM' ||
        owner.remoteImportKey ||
        owner.jsonImportKey ||
        owner.status !== 'SCHEDULED' ||
        !owner.scheduledAt ||
        owner.scheduledAt <= new Date() ||
        owner.scheduleMode !== 'TELEGRAM_NATIVE' ||
        owner.sourceType !== 'MTPROTO' ||
        owner.sourceId !== post.sourceId
      )
        throw refuse();
    }
  }
  if (evidence.publishedIds.length) {
    const [operations, posts] = await Promise.all([
      tx.telegramManagedPostSendOperation.findMany({
        where: {
          workspaceId,
          channelId: telegramChannelId,
          messageIds: { hasSome: evidence.publishedIds },
        },
        select: {
          postId: true,
          status: true,
          messageIds: true,
          managedPost: {
            select: {
              origin: true,
              remoteImportKey: true,
              jsonImportKey: true,
            },
          },
        },
      }),
      tx.telegramManagedPost.findMany({
        where: {
          workspaceId,
          telegramChannelId,
          telegramMessageIds: { hasSome: evidence.publishedIds },
        },
        select: {
          id: true,
          origin: true,
          remoteImportKey: true,
          jsonImportKey: true,
          status: true,
          telegramIdVerificationStatus: true,
          text: true,
          imageUrls: true,
          mediaItems: true,
          telegramMessageIds: true,
        },
      }),
    ]);
    for (const id of evidence.publishedIds) {
      const matching = operations.filter((operation) =>
        operation.messageIds.includes(id),
      );
      const operation = matching[0];
      const owners = posts.filter((owner) =>
        owner.telegramMessageIds.includes(id),
      );
      if (matching.length === 1) {
        if (
          operation.postId === post.id ||
          operation.status !== 'ACKED' ||
          operation.managedPost.origin !== 'SYSTEM' ||
          operation.managedPost.remoteImportKey ||
          operation.managedPost.jsonImportKey ||
          owners.some((owner) => owner.id !== operation.postId)
        )
          throw refuse();
        continue;
      }
      const owner = owners[0];
      const message = evidence.publishedMessages.find(
        (candidate) => candidate.id === id,
      );
      if (
        matching.length ||
        owners.length !== 1 ||
        owner.id === post.id ||
        owner.origin !== 'SYSTEM' ||
        owner.remoteImportKey ||
        owner.jsonImportKey ||
        owner.status !== 'PUBLISHED' ||
        owner.telegramIdVerificationStatus !== 'VERIFIED' ||
        owner.telegramMessageIds.length !== 1 ||
        !message ||
        message.hasMedia !== false ||
        message.groupedId !== null ||
        typeof message.text !== 'string' ||
        !message.text ||
        !normalizeTelegramPlainText(message.text) ||
        normalizeManagedPostMarkup(owner.text ?? '') !==
          normalizeTelegramPlainText(message.text) ||
        normalizeTelegramPostMediaItems(owner.mediaItems, owner.imageUrls)
          .length
      )
        throw refuse();
    }
  }
}
