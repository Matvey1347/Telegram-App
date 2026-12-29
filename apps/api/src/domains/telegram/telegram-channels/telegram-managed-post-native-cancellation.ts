import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, type Logger } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostStatus,
  TelegramSourceType,
  type TelegramManagedPost,
  type TelegramManagedPostRemoteStatus,
} from '@prisma/client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { ScheduledCancellationRejected } from '@api/telegram/shared/mtproto/telegram-scheduled-cancellation-ack';
import { telegramReadFailureClass } from '@api/telegram/shared/mtproto/telegram-read-failure-class';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { nativeScheduleContentMatches } from './telegram-managed-post-rescheduler-repair';
import {
  noReplacementIntent,
  replacementIntentData,
  replacementLease,
  type NativeCancellationReplacement,
} from './telegram-managed-post-replacement-recovery';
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
  recoverFrom?: { owner: string; fingerprint: string };
};

/** Errors after which it is unknown whether Telegram deleted the message, with the claim they left. */
const unconfirmedClaims = new WeakMap<Error, string>();

/** The claim still fencing the post when this error means a lost answer, not a refusal. */
export function unconfirmedCancellationClaim(error: unknown) {
  return error instanceof Error ? unconfirmedClaims.get(error) : undefined;
}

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
  /** Another post takes this time: a crash is finished by the publication pass. */
  replacement?: NativeCancellationReplacement,
) {
  const { prisma, mtprotoClient, access, logger } = deps;
  const recovering = conversion?.recoverFrom;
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
  const scheduledIdentity: Prisma.TelegramManagedPostWhereInput = {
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
    if (previous && replacement)
      await prisma.telegramManagedPost.updateMany({
        where: {
          ...scheduledIdentity,
          deliveryClaimOwner: previous.deliveryClaimOwner,
        },
        data: replacementIntentData(replacement),
      });
    return previous?.deliveryClaimOwner;
  };
  const planned = Math.floor(scheduleAt.getTime() / 1000);
  const remoteDeadline = recovering ? new Date(planned * 1000) : scheduleAt;
  if (remoteDeadline.getTime() <= Date.now()) {
    if (recovering)
      throw new ConflictException(
        'The original Telegram publication time has elapsed.',
      );
    const previous = await readAcknowledgement();
    if (previous) return previous;
    throw new Error(
      'The original future Telegram schedule must be verified before cancellation.',
    );
  }
  const conversionIdentity = conversion && {
    botApiConversionIntent: { equals: conversion.target },
    telegramChannel: {
      is: {
        isActive: true,
        telegramChatId: post.telegramChannel.telegramChatId,
      },
    },
  };
  const claimable: Prisma.TelegramManagedPostWhereInput = {
    ...scheduledIdentity,
    ...(post.updatedAt ? { updatedAt: post.updatedAt } : {}),
    deliveryClaimOwner: recovering?.owner ?? null,
    ...(recovering && conversionIdentity),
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
  };
  const acquireClaim = () =>
    prisma.telegramManagedPost.updateMany({
      where: claimable,
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
        ...(conversion &&
          !recovering && { botApiConversionIntent: conversion.target }),
        // An intent left by older code must not make this claim a replacement.
        ...(replacement
          ? replacementIntentData(replacement)
          : !conversion && noReplacementIntent),
      },
    });
  if (!recovering && (await acquireClaim()).count !== 1) {
    const previous = await readAcknowledgement();
    if (previous) return previous;
    throw new Error(
      'The Telegram cancellation is active or requires reconciliation.',
    );
  }
  // Persisted at once: after a crash the next process already has the wake.
  if (replacement)
    notifyScheduledTaskDueWorkChanged('telegram.managed_posts.publish_due');
  const ownedSchedule: Prisma.TelegramManagedPostWhereInput = {
    ...scheduledIdentity,
    deliveryClaimOwner: owner,
    ...conversionIdentity,
    ...(conversion && { sendOperations: { none: {} } }),
  };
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
        ...(conversion && {
          cancellationIdentityForIds: post.telegramScheduledMessageIds,
        }),
      });
    } catch (error) {
      // The class only: the exception text can carry session material.
      logger.warn(
        `Sender queue read failed before cancellation: channel=${post.telegramChannelId} account=${post.sourceId} class=${telegramReadFailureClass(error)}`,
      );
      throw error;
    }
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
    const fingerprintFor = (snapshot: typeof queue) => {
      const byId = new Map(
        snapshot.map((message) => [message.id, message.cancellationIdentity]),
      );
      const identities = post.telegramScheduledMessageIds.map((id) =>
        byId.get(id),
      );
      return byId.size === snapshot.length && identities.every(Boolean)
        ? createHash('sha256')
            .update(
              JSON.stringify([
                post.sourceId,
                channelReference.telegramChatId,
                identities,
              ]),
            )
            .digest('hex')
        : undefined;
    };
    const fingerprint = conversion ? fingerprintFor(queue) : undefined;
    if (
      conversion &&
      !fingerprint &&
      queue.some(
        (message) =>
          post.telegramScheduledMessageIds.includes(message.id) &&
          message.mediaKind === 'MessageMediaWebPage',
      )
    )
      throw new ConflictException(
        'The original Telegram message identity could not be verified for conversion.',
      );
    const verifyOriginal = (snapshot: typeof queue) => {
      if (recovering && fingerprintFor(snapshot) !== recovering.fingerprint)
        throw new Error(
          'The saved original Telegram message identity could not be verified.',
        );
    };
    if (recovering && fingerprint !== recovering.fingerprint)
      throw new Error(
        'The saved original Telegram message identity could not be verified.',
      );
    if (conversion && !recovering) await conversion.recordRevision();
    started = !conversion && !replacement;
    try {
      await mtprotoClient.deleteScheduledPost({
        ...credentials,
        channel: channelReference,
        messageIds: post.telegramScheduledMessageIds,
        scheduleAt: remoteDeadline,
        ...(recovering && { verifyBeforeDelete: verifyOriginal }),
        ...(replacement && {
          beforeDelete: async () => {
            const renewed = await prisma.telegramManagedPost.updateMany({
              where: ownedSchedule,
              data: replacementLease(),
            });
            if (renewed.count !== 1)
              throw new Error(
                'The cancellation claim changed before Telegram deletion.',
              );
            started = true;
          },
        }),
        ...(conversion && {
          beforeDelete: async () => {
            if (recovering) {
              // Rotate the blocking claim only after verifying the original queue.
              if ((await acquireClaim()).count !== 1)
                throw new Error('The previous cancellation claim changed.');
              await conversion.recordRevision();
            }
            if (
              (await prisma.telegramManagedPost.count({
                where: ownedSchedule,
              })) !== 1
            )
              throw new Error(
                'The cancellation claim changed before Telegram deletion.',
              );
            started = true;
          },
        }),
      });
    } catch (error) {
      // An explicit channel-wide rejection is the only result that permits another attempt.
      if (fingerprint && error instanceof ScheduledCancellationRejected) {
        await prisma.telegramManagedPost.updateMany({
          where: ownedSchedule,
          data: {
            deliveryClaimOwner: `native-cancel:rejected:${randomUUID()}:${fingerprint}`,
          },
        });
      }
      throw error;
    }
    // The local queue projection is the durable acknowledgement for a conversion.
    if (recovering && remoteDeadline.getTime() <= Date.now())
      throw new Error('The original Telegram publication time has elapsed.');
    const ack = await prisma.telegramManagedPost.updateMany({
      where: {
        ...ownedSchedule,
        ...(recovering && {
          scheduledAt: { equals: scheduleAt, gt: new Date() },
        }),
      },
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
  } catch (error) {
    if (recovering)
      throw new ConflictException(
        'Telegram cancellation remains unconfirmed. Verify the original schedule before recovering.',
      );
    if (started && !conversion && error instanceof Error)
      unconfirmedClaims.set(error, owner);
    throw error;
  } finally {
    // A missing acknowledgement permanently fences automatic cancellation retries.
    if (!recovering && !started) {
      await prisma.telegramManagedPost.updateMany({
        where: { ...where, deliveryClaimOwner: owner },
        data: {
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
          ...(conversion && { botApiConversionIntent: Prisma.DbNull }),
          ...(replacement && noReplacementIntent),
        },
      });
    }
  }
}
