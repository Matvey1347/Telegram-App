import { releaseManagedPostSchedule, type ManagedPostScheduleCheckpoints } from './telegram-managed-post-schedule-admission';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { randomUUID } from 'node:crypto';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { readTelegramImportClock } from './telegram-import-operation-time';
import { nativeScheduleContentMatches, scheduledPostRescheduleWhere } from './telegram-managed-post-rescheduler-repair';
import {
  assertRescheduleActive,
  rescheduleContext,
  verifyOverdueNativeReplacement,
} from './telegram-managed-post-rescheduler.remote';
import type { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { assertNativeRescheduleSource, NATIVE_RESCHEDULE_OWNER_PREFIX } from './telegram-native-reschedule-store';
import { finishBatchAckProjection, loadBatchAckProjection } from './telegram-reschedule-batch-acknowledgement';

/** One claimed replacement generation; accepted IDs survive projection failure. */
export async function publishNativeReplacement(input: {
  prisma: PrismaService;
  mtproto: TelegramMtprotoClient;
  store: TelegramManagedPostNativeRecoveryStore;
  post: TelegramManagedPost;
  sourceId: string;
  params: Parameters<TelegramMtprotoClient['publishPost']>[0];
  onCancel: () => void;
}) {
  const context = rescheduleContext.getStore();
  if (
    !context ||
    (context.replacementFor !== input.post.id &&
      context.confirmedMissingScheduleFor !== input.post.id) ||
    !input.params.scheduleAt
  )
    throw new Error(
      'Native replacement requires the exact active recovery claim',
    );
  const identity = {
    postId: input.post.id,
    workspaceId: input.post.workspaceId,
    channelId: input.post.telegramChannelId,
    owner: context.owner,
    adPlacementOwner: context.adPlacementOwner,
  };
  await input.store.prepare({
    ...identity,
    sourceId: input.sourceId,
    scheduledAt: input.params.scheduleAt,
    ...(context.ordinaryReplacement || context.assertOperationActive ? {
      previousScheduledAt: input.post.scheduledAt,
      previousSourceId: input.post.sourceId,
      verifiedReplacementSourceId: context.verifiedReplacementSourceId,
    } : {}),
    oldMessageIds: input.post.telegramScheduledMessageIds,
  });
  const ids = await input.mtproto.publishPost({
    ...input.params,
    beforeSend: async (checkpoint) => {
      await input.params.beforeSend?.(checkpoint);
      if (context.replacementFor !== input.post.id)
        await input.store.start(identity);
    },
    replacement:
      context.replacementFor === input.post.id
        ? {
            messageIds: input.post.telegramScheduledMessageIds,
            requireCancellationAcknowledgement: context.ordinaryReplacement,
            previousScheduledAt: context.ordinaryReplacement && !context.verifiedOverdueReplacement
              ? input.post.scheduledAt! : undefined,
            validate: (messages) => {
              if (!nativeScheduleContentMatches(input.post, messages) ||
                (context.ordinaryReplacement && (!input.post.scheduledAt ||
                  messages.some((message) => !message.date ||
                    Math.floor(new Date(message.date).getTime() / 1000) !==
                    Math.floor(input.post.scheduledAt!.getTime() / 1000)))))
                throw new Error(
                  'Scheduled post identity changed; no schedule was cancelled',
                );
            },
            beforeChange: async () => {
              await assertRescheduleActive(input.prisma, input.post.id);
              const previous = context.ordinaryReplacement
                ? { scheduledAt: input.post.scheduledAt!, updatedAt: input.post.updatedAt, sourceId: input.post.sourceId,
                    verifiedOverdueReplacement: context.verifiedOverdueReplacement }
                : undefined;
              if (previous) await input.store.start(identity, previous);
              else await input.store.start(identity);
              input.onCancel();
            },
            afterCancel: () => input.store.cancelled(identity),
          }
        : undefined,
  });
  await input.store.acknowledged({ ...identity, newMessageIds: ids });
  await assertRescheduleActive(input.prisma, input.post.id);
  return ids;
}

/** A failed response never becomes proof that a newly accepted schedule is absent. */
export async function retainNativeReplacementFailure(input: {
  prisma: PrismaService;
  store: TelegramManagedPostNativeRecoveryStore;
  postId: string;
  workspaceId: string;
  channelId: string;
}) {
  const context = rescheduleContext.getStore();
  if (
    !context ||
    (context.replacementFor !== input.postId &&
      context.confirmedMissingScheduleFor !== input.postId)
  )
    return false;
  const identity = { ...input, owner: context.owner };
  if (context.assertOperationActive) {
    try {
      const receipt = await input.store.read(input.postId, input.workspaceId, input.channelId);
      // PREPARED is written before the transport starts cancellation. A failed
      // preparation must keep the original schedule and leave the same command
      // eligible for a fenced retry; the worker separately examines admission.
      if (!receipt || receipt.owner !== context.owner || (receipt.status === 'PREPARED' && !receipt.cancelledAt)) return true;
    } catch { /* An unavailable journal cannot establish a pre-effect failure. */ }
  }
  try {
    await input.store.failed(identity);
  } catch {
    /* Never clear evidence after a persistence failure. */
  }
  await input.prisma.telegramManagedPost.updateMany({
    where: {
      id: input.postId,
      workspaceId: input.workspaceId,
      telegramChannelId: input.channelId,
      status: 'SCHEDULED',
      deliveryClaimOwner: context.owner,
    },
    data: {
      telegramRemoteStatus: 'UNKNOWN',
      lastError:
        'Native schedule recreation did not complete. Reconcile the saved replacement evidence and Telegram queue before retrying.',
    },
  });
  return true;
}

/** Recover a saved acknowledgement after a lost response/projection, without sending. */
export async function recoverAcknowledgedNativeReplacement(input: {
  prisma: PrismaService;
  post: TelegramManagedPost;
  owner: string;
  queuesBySource: ReadonlyMap<string, NonNullable<Parameters<typeof nativeScheduleContentMatches>[1]>>;
  beforeProjection?: (tx: Prisma.TransactionClient) => Promise<void>;
  afterProjection?: (tx: Prisma.TransactionClient) => Promise<void>;
}) {
  const receipt =
    await input.prisma.telegramManagedPostNativeRecovery.findFirst({
      where: {
        postId: input.post.id,
        workspaceId: input.post.workspaceId,
        channelId: input.post.telegramChannelId,
      },
    });
  if (!receipt || receipt.status !== 'ACKED') return false;
  if (
    receipt.sourceId === input.post.sourceId &&
    input.post.scheduledAt?.getTime() === receipt.scheduledAt.getTime() &&
    JSON.stringify(receipt.newMessageIds) ===
      JSON.stringify(input.post.telegramScheduledMessageIds)
  )
    return false;
  if (
    receipt.originalScheduledAt &&
    (input.post.scheduledAt?.getTime() !== +receipt.originalScheduledAt ||
      input.post.sourceId !== receipt.originalSourceId ||
      JSON.stringify(input.post.telegramScheduledMessageIds) !== JSON.stringify(receipt.oldMessageIds))
  ) {
    throw new Error('Original native schedule changed; the saved acknowledgement needs reconciliation');
  }
  const projected = {
    ...input.post,
    telegramScheduledMessageIds: receipt.newMessageIds,
  };
  const snapshot = input.queuesBySource.get(receipt.sourceId);
  const byId = new Map(snapshot?.map((message) => [message.id, message]));
  const confirmed = nativeScheduleContentMatches(projected, snapshot) &&
    receipt.newMessageIds.length > 0 && receipt.newMessageIds.every((id) => {
      const date = byId.get(id)?.date;
      return date && Math.floor(new Date(date).getTime() / 1000) === Math.floor(+receipt.scheduledAt / 1000);
    });
  if (!confirmed)
    throw new Error(
      'Saved native acknowledgement is not confirmed in Telegram; no replacement sent',
    );
  let wakePlacement = false;
  const result = await input.prisma.$transaction(async (tx) => {
    await input.beforeProjection?.(tx);
    const commandId = receipt.owner.startsWith(NATIVE_RESCHEDULE_OWNER_PREFIX)
      ? receipt.owner.slice(NATIVE_RESCHEDULE_OWNER_PREFIX.length) : undefined;
    const command = commandId ? await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
      where: {
        id: commandId, workspaceId: input.post.workspaceId, channelId: input.post.telegramChannelId, postId: input.post.id,
        status: { in: ['RUNNING', 'UNKNOWN'] }, originalScheduledAt: input.post.scheduledAt!, scheduledAt: receipt.scheduledAt,
        sourceId: receipt.sourceId, oldMessageIds: { equals: receipt.oldMessageIds },
      },
    }) : undefined;
    if (commandId) {
      if (!command) throw new Error('Native reschedule receipt has changed before reconciliation');
      await assertNativeRescheduleSource(tx, command);
    }
    const batchItem = await loadBatchAckProjection(tx, receipt);
    const admission = await tx.telegramManagedPostScheduleAdmission.findFirst({
      where: {
        postId: input.post.id,
        workspaceId: input.post.workspaceId,
        channelId: input.post.telegramChannelId,
        nativeSourceId: receipt.sourceId,
        nativeBookedAt: receipt.scheduledAt,
      },
      select: { nativeTelegramChatId: true, nativeTelegramUserId: true },
    });
    const updated = await tx.telegramManagedPost.updateMany({
      where: {
        id: input.post.id,
        workspaceId: input.post.workspaceId,
        telegramChannelId: input.post.telegramChannelId,
        status: 'SCHEDULED',
        scheduledAt: input.post.scheduledAt,
        sourceId: input.post.sourceId,
        telegramScheduledMessageIds: { equals: input.post.telegramScheduledMessageIds },
        nativeRecovery: {
          is: { owner: receipt.owner, status: 'ACKED', newMessageIds: { equals: receipt.newMessageIds } },
        },
        deliveryClaimOwner: input.owner,
        deliveryClaimExpiresAt: { gt: new Date() },
      },
      data: {
        scheduledAt: receipt.scheduledAt,
        ...(command && { publicationSlotId: null }),
        telegramScheduledMessageIds: receipt.newMessageIds,
        sourceId: receipt.sourceId,
        nativeTelegramChatId: admission?.nativeTelegramChatId ?? command?.telegramChatId ?? batchItem?.operation.telegramChatId ?? null,
        nativeTelegramUserId: admission?.nativeTelegramUserId ?? command?.telegramUserId ?? batchItem?.telegramUserId ?? null,
        sourceType: 'MTPROTO',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        telegramMessageIds: [],
        telegramMessageUrls: [],
        publishedAt: null,
        telegramIdVerificationStatus: 'UNVERIFIED',
        lastError: null,
      },
    });
    if (updated.count === 1) {
      await releaseManagedPostSchedule(tx, input.post.id);
      if (command) {
        const projected = await tx.telegramManagedPost.findUniqueOrThrow({ where: { id: input.post.id }, select: { updatedAt: true } });
        const saved = await tx.telegramManagedPostNativeRescheduleOperation.updateMany({
          where: { id: command.id, status: command.status, updatedAt: command.updatedAt },
          data: (command.adSalePlacementId || command.vpOperationId) ? { status: 'PENDING', dueAt: await readTelegramImportClock(tx), claimToken: null, errorCode: null } : { status: 'SUCCESS', resultRevision: projected.updatedAt, newMessageIds: receipt.newMessageIds, dueAt: null, claimToken: null, errorCode: null },
        });
        if (saved.count !== 1) throw new Error('Native reschedule receipt changed before acknowledgement projection');
        wakePlacement = Boolean(command.adSalePlacementId || command.vpOperationId);
      }
      if (batchItem) await finishBatchAckProjection(tx, batchItem, receipt);
      await input.afterProjection?.(tx);
    }
    return updated;
  });
  if (wakePlacement) scheduledTaskWakeNotifier.emit('telegram-native-reschedule');
  if (result.count !== 1)
    throw new Error(
      'Recovery claim changed before native acknowledgement projection',
    );
  return true;
}

/** Shared native publication branch; replacement never opens the obsolete sender. */
export async function publishNativeManagedPost(
  input: Parameters<typeof publishNativeReplacement>[0],
) {
  if (
    rescheduleContext.getStore()?.replacementFor === input.post.id ||
    rescheduleContext.getStore()?.confirmedMissingScheduleFor === input.post.id
  )
    return publishNativeReplacement(input);
  if (input.post.status === 'SCHEDULED' && input.post.telegramScheduledMessageIds.length)
    throw new Error('Existing native schedule requires protected replacement');
  await assertRescheduleActive(input.prisma, input.post.id);
  return input.mtproto.publishPost(input.params);
}

export async function rethrowNativeReplacementFailure(
  input: Parameters<typeof retainNativeReplacementFailure>[0],
) {
  if (await retainNativeReplacementFailure(input))
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_FAILED',
      'Native schedule recreation did not complete; reconcile the saved evidence before retrying.',
    );
}

/** Fence projection with the same live claim that admitted native replacement. */
export function managedPostPublicationProjectionWhere(
  post: Pick<
    TelegramManagedPost,
    'id' | 'workspaceId' | 'telegramChannelId' | 'updatedAt' | 'status'
  >,
  nativeAdmissionHeld = false,
): Prisma.TelegramManagedPostWhereUniqueInput {
  const context = rescheduleContext.getStore();
  const delivery = managedPostDeliveryContext.getStore();
  return {
    id: post.id,
    workspaceId: post.workspaceId,
    telegramChannelId: post.telegramChannelId,
    ...(nativeAdmissionHeld && {
      updatedAt: post.updatedAt,
      status: post.status,
      scheduleAdmission: { isNot: null },
    }),
    ...(context
      ? {
          status: 'SCHEDULED',
          deliveryClaimOwner: context.owner,
          deliveryClaimExpiresAt: { gt: new Date() },
        }
      : delivery?.batch || delivery?.owner.startsWith('operator:')
        ? {
            status: 'PUBLISHING',
            deliveryClaimOwner: delivery.owner,
            deliveryClaimExpiresAt: { gt: new Date() },
          }
        : {}),
  };
}

export async function withOrdinaryNativeReplacement<T>(input: {
  prisma: PrismaService;
  post: TelegramManagedPost;
  channelReference: ReturnType<TelegramChannelAccessService['mtprotoChannelReference']>;
  access: TelegramChannelAccessService;
  mtprotoClient: TelegramMtprotoClient;
  scheduleAt?: Date;
  command?: ManagedPostScheduleCheckpoints['ordinaryNativeReschedule'];
  publish: (scheduleAt: Date) => Promise<T>;
}) {
  const { prisma, post, scheduleAt, channelReference } = input;
  if (!scheduleAt || scheduleAt <= new Date() || !post.scheduledAt ||
      post.sourceType !== 'MTPROTO' ||
      !post.sourceId || !post.telegramScheduledMessageIds.length ||
      post.origin !== 'SYSTEM' || post.telegramLinkSource !== 'AUTO' ||
      post.remoteImportKey || !channelReference.telegramChatId)
    throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'Existing native schedule requires reconciliation');
  const isOverdue = post.scheduledAt <= new Date();
  if (isOverdue && (post.publishedAt || post.deliveryAttemptCount ||
      post.telegramMessageIds.some((id) => !post.telegramScheduledMessageIds.includes(id))))
    throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'Overdue post has previous delivery evidence that requires reconciliation');
  const command = input.command;
  if (command && (+post.updatedAt !== +command.expectedRevision || +post.scheduledAt !== +command.originalScheduledAt ||
    post.sourceId !== command.sourceId || JSON.stringify(post.telegramScheduledMessageIds) !== JSON.stringify(command.oldMessageIds)))
    throw new Error('The original native schedule changed after admission');
  const owner = command?.owner ?? `reschedule:${randomUUID()}`;
  const scope = { id: post.id, workspaceId: post.workspaceId, telegramChannelId: post.telegramChannelId };
  const claim = (tx: Prisma.TransactionClient) => tx.telegramManagedPost.updateMany({
    where: {
      ...scheduledPostRescheduleWhere(post.workspaceId, post.telegramChannelId, [post.id], command?.adPlacementOwner),
      ...scope, updatedAt: post.updatedAt,
      deliveryClaimOwner: null, sendOperations: { none: {} },
      OR: [
        { nativeRecovery: { is: null } },
        { nativeRecovery: { is: { status: { in: ['ACKED', 'PREPARED', 'REJECTED'] } } } },
      ],
    },
    data: { deliveryClaimOwner: owner, deliveryClaimExpiresAt: new Date(Date.now() + 120_000),
      ...(command && { updatedAt: post.updatedAt }) },
  });
  const admitted = command ? await prisma.$transaction(async tx => { await command.beforeClaim(tx); return claim(tx); }) : await claim(prisma);
  if (admitted.count !== 1) throw new Error('The native schedule changed or is already claimed');
  let projected = false;
  try {
    if (isOverdue && await prisma.telegramManagedPost.findFirst({
      where: {
        workspaceId: post.workspaceId, telegramChannelId: post.telegramChannelId,
        id: { not: post.id }, telegramScheduledMessageIds: { hasSome: post.telegramScheduledMessageIds },
      },
      select: { id: true },
    }))
      throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'Overdue Telegram scheduled IDs are referenced by another managed post');
    const verifiedReplacementSourceId = isOverdue
      ? await verifyOverdueNativeReplacement(input, post, channelReference)
      : undefined;
    const result = await rescheduleContext.run(
      { owner, adPlacementOwner: command?.adPlacementOwner, scheduledAt: scheduleAt, replacementFor: post.id,
        ordinaryReplacement: true, verifiedOverdueReplacement: isOverdue, verifiedReplacementSourceId,
        signal: command ? AbortSignal.any([AbortSignal.timeout(60_000), command.signal]) : AbortSignal.timeout(60_000),
        assertOperationActive: command?.assertActive },
      () => input.publish(scheduleAt),
    );
    projected = true;
    return result;
  } finally {
    if (command) {
      await prisma.$executeRaw`
        UPDATE "TelegramManagedPost" post SET "deliveryClaimOwner" = NULL, "deliveryClaimExpiresAt" = NULL
        WHERE id = ${post.id} AND "workspaceId" = ${post.workspaceId} AND "telegramChannelId" = ${post.telegramChannelId}
          AND "deliveryClaimOwner" = ${owner}
          AND (${projected} OR NOT EXISTS (
            SELECT 1 FROM "TelegramManagedPostNativeRecovery" recovery
            WHERE recovery."postId" = post.id AND recovery.owner = ${owner}
              AND recovery.status NOT IN ('PREPARED', 'REJECTED')
          ))`.catch(() => undefined);
    } else await prisma.telegramManagedPost.updateMany({
      where: {
        ...scope, deliveryClaimOwner: owner,
        ...(projected ? {} : {
          OR: [
            { nativeRecovery: { is: null } },
            { nativeRecovery: { is: { owner: { not: owner } } } },
            { nativeRecovery: { is: { status: { in: ['PREPARED', 'REJECTED'] } } } },
          ],
        }),
      },
      data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
    }).catch(() => undefined); // A failed cleanup must retain the evidence and original operation outcome.
  }
}
