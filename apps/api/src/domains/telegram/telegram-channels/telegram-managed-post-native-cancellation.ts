import { randomUUID } from 'node:crypto';
import type { Logger } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostStatus,
  TelegramSourceType,
  type TelegramManagedPost,
  type TelegramManagedPostRemoteStatus,
} from '@prisma/client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { telegramReadFailureClass } from '@api/telegram/shared/mtproto/telegram-read-failure-class';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { nativeScheduleContentMatches } from './telegram-managed-post-rescheduler-repair';
import { telegramPostsBadRequest } from './telegram-posts.errors';

export type NativeCancellationPost = Pick<
  TelegramManagedPost,
  | 'id'
  | 'telegramChannelId'
  | 'sourceType'
  | 'sourceId'
  | 'telegramScheduledMessageIds'
  | 'scheduledAt'
  | 'text'
  | 'imageUrls'
  | 'mediaItems'
> & {
  updatedAt?: Date;
  scheduleMode?: string | null;
  telegramRemoteStatus?: TelegramManagedPostRemoteStatus;
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
  };
};

export type NativeCancellationBotConversion = {
  target: {
    sourceId: string;
    publishMode?: 'RICH_MESSAGE';
    text?: string;
    imageUrls?: string[];
    mediaItems?: Prisma.InputJsonArray;
  };
  recordRevision: () => Promise<unknown>;
};

export async function cancelNativeManagedPost(
  deps: {
    prisma: PrismaService;
    mtprotoClient: TelegramMtprotoClient;
    access: TelegramChannelAccessService;
    logger: Logger;
  },
  workspaceId: string,
  post: NativeCancellationPost,
  eligibility?: Prisma.TelegramManagedPostWhereInput,
  conversion?: NativeCancellationBotConversion,
) {
  const { prisma, mtprotoClient, access, logger } = deps;
  if (!post.telegramScheduledMessageIds.length) {
    if (
      post.scheduleMode === 'TELEGRAM_NATIVE' ||
      post.telegramRemoteStatus === 'UNKNOWN'
    )
      throw new Error(
        'Native schedule has no verified Telegram IDs; reconcile before cancellation',
      );
    return;
  }
  if (post.sourceType !== TelegramSourceType.MTPROTO || !post.sourceId) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_SCHEDULED',
      'Scheduled post has no MTProto source and cannot be cancelled safely',
    );
  }
  const channelReference = access.mtprotoChannelReference(post.telegramChannel);
  if (!channelReference.telegramChatId && !channelReference.username)
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
      'Scheduled post channel has no Telegram reference',
    );
  const scheduleAt = post.scheduledAt;
  if (!channelReference.telegramChatId || !scheduleAt)
    throw new Error(
      'The original future Telegram schedule must be verified before cancellation.',
    );
  const owner = `native-cancel:${randomUUID()}`;
  const acknowledgedOwner = owner.replace(
    'native-cancel:',
    'native-cancel-acked:',
  );
  const where = {
    id: post.id,
    workspaceId,
    telegramChannelId: post.telegramChannelId,
  };
  const scheduledIdentity = {
    ...where,
    status: TelegramManagedPostStatus.SCHEDULED,
    scheduledAt: scheduleAt,
    sourceId: post.sourceId,
    sourceType: TelegramSourceType.MTPROTO,
    telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
    ...(eligibility && { AND: [eligibility] }),
  };
  const readAcknowledgement = async () => {
    if (conversion) return;
    const previous = await prisma.telegramManagedPost.findFirst({
      where: {
        ...scheduledIdentity,
        deliveryClaimOwner: { startsWith: 'native-cancel-acked:' },
      },
      select: { deliveryClaimOwner: true },
    });
    return previous?.deliveryClaimOwner;
  };
  if (scheduleAt.getTime() <= Date.now()) {
    const previous = await readAcknowledgement();
    if (previous) return previous;
    throw new Error(
      'The original future Telegram schedule must be verified before cancellation.',
    );
  }
  const claim = await prisma.telegramManagedPost.updateMany({
    where: {
      ...scheduledIdentity,
      ...(post.updatedAt ? { updatedAt: post.updatedAt } : {}),
      deliveryClaimOwner: null,
      sendOperations: { none: {} },
      OR: [
        { nativeRecovery: { is: null } },
        {
          nativeRecovery: {
            is: {
              status: 'ACKED',
              scheduledAt: scheduleAt,
              sourceId: post.sourceId,
              newMessageIds: { equals: post.telegramScheduledMessageIds },
            },
          },
        },
      ],
    },
    data: {
      deliveryClaimOwner: owner,
      deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
      ...(conversion && { botApiConversionIntent: conversion.target }),
    },
  });
  if (claim.count !== 1) {
    const previous = await readAcknowledgement();
    if (previous) return previous;
    throw new Error(
      'The Telegram cancellation is active or requires reconciliation.',
    );
  }
  let started = false;
  try {
    const overlapping = await prisma.telegramManagedPost.findFirst({
      where: {
        workspaceId,
        telegramChannelId: post.telegramChannelId,
        id: { not: post.id },
        telegramScheduledMessageIds: {
          hasSome: post.telegramScheduledMessageIds,
        },
      },
      select: { id: true },
    });
    if (overlapping)
      throw new Error(
        'Telegram scheduled IDs are shared by multiple posts. Reconcile before cancellation.',
      );
    const account = await access.connectedAccount(
      workspaceId,
      post.telegramChannelId,
      post.sourceId,
    );
    const credentials = access.accountCredentials(account);
    let queue: Awaited<
      ReturnType<TelegramMtprotoClient['getScheduledHistory']>
    >;
    try {
      queue = await mtprotoClient.getScheduledHistory({
        ...credentials,
        channel: channelReference,
        requireDeletionAccess: true,
      });
    } catch (error) {
      // The class only: the exception text can carry session material.
      logger.warn(
        `Sender queue read failed before cancellation: channel=${post.telegramChannelId} account=${post.sourceId} class=${telegramReadFailureClass(error)}`,
      );
      throw error;
    }
    const planned = Math.floor(scheduleAt.getTime() / 1000);
    if (
      !nativeScheduleContentMatches(post, queue) ||
      !post.telegramScheduledMessageIds.every((id) => {
        const date = queue.find((message) => message.id === id)?.date;
        return date && Math.floor(new Date(date).getTime() / 1000) === planned;
      })
    ) {
      throw new Error(
        'The original Telegram schedule could not be verified. Reconcile before cancellation.',
      );
    }
    if (conversion) await conversion.recordRevision();
    started = true;
    await mtprotoClient.deleteScheduledPost({
      ...credentials,
      channel: channelReference,
      messageIds: post.telegramScheduledMessageIds,
      scheduleAt,
    });
    // The local queue projection is the durable acknowledgement for a conversion.
    const ack = await prisma.telegramManagedPost.updateMany({
      where: { ...scheduledIdentity, deliveryClaimOwner: owner },
      data: conversion
        ? {
            ...conversion.target,
            sourceType: 'BOT',
            botOnlySchedule: true,
            scheduleMode: 'LOCAL',
            telegramRemoteStatus: 'NONE',
            telegramScheduledMessageIds: [],
            deliveryClaimOwner: null,
            deliveryClaimExpiresAt: null,
            deliveryNextAttemptAt: null,
            lastError: null,
            lastTelegramSyncNote:
              'Native scheduled copy cancelled; scheduled locally for Bot API delivery.',
            botApiConversionIntent: Prisma.DbNull,
          }
        : { deliveryClaimOwner: acknowledgedOwner },
    });
    if (ack.count !== 1)
      throw new Error('The Telegram cancellation requires reconciliation.');
    return acknowledgedOwner;
  } finally {
    // A missing acknowledgement permanently fences automatic cancellation retries.
    if (!started) {
      await prisma.telegramManagedPost.updateMany({
        where: { ...where, deliveryClaimOwner: owner },
        data: {
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
          ...(conversion && { botApiConversionIntent: Prisma.DbNull }),
        },
      });
    }
  }
}
