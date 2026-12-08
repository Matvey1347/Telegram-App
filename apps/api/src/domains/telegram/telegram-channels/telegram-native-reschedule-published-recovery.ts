import type { TelegramManagedPost } from '@prisma/client';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { parseNativeScheduleCheckpoint } from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { initialNativeScheduleMatches } from './telegram-managed-post-initial-native-reconciliation.service';
import {
  assertNativeAccountCredentialSnapshot,
  lockNativeObservationScope,
  validNativeObservationIds,
} from './telegram-managed-post-native-observation-lock';
import {
  managedPostScheduleContentHash,
  releaseManagedPostSchedule,
} from './telegram-managed-post-schedule-admission';
import {
  assertNativeRescheduleClaim,
  assertNativeRescheduleSource,
  assertUniqueNativePublishedIdentity,
  checkpointNativeReschedule,
  nativeRescheduleOwner,
  NativeRescheduleScopeChanged,
  type NativeRescheduleClaim,
} from './telegram-native-reschedule-store';
import type { NativePlacementReschedulePort } from './telegram-native-reschedule-owner';

const sameIds = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((id, index) => id === right[index]);

/** After the booked deadline, require Telegram's exact scheduled-to-published
 * update lineage. Scheduled IDs are never copied into the published namespace. */
export async function recoverPublishedNativeAcknowledgement(input: {
  prisma: PrismaService;
  access: TelegramChannelAccessService;
  mtproto: TelegramMtprotoClient;
  account: Awaited<
    ReturnType<TelegramChannelAccessService['connectedAccount']>
  >;
  row: NativeRescheduleClaim;
  post: TelegramManagedPost;
  port: NativePlacementReschedulePort;
  signal: AbortSignal;
}) {
  const { prisma, access, mtproto, account, row, post, port, signal } = input;
  if (!port.projectPublishedAcknowledgement)
    throw new NativeRescheduleScopeChanged();
  const owner = nativeRescheduleOwner(row.id);
  const checkpoint = parseNativeScheduleCheckpoint(row.nativeUpdatesCheckpoint);
  const receipt = await prisma.telegramManagedPostNativeRecovery.findUnique({
    where: { postId: row.postId },
  });
  if (
    !checkpoint ||
    !receipt ||
    receipt.owner !== owner ||
    receipt.status !== 'ACKED' ||
    receipt.sourceId !== row.sourceId ||
    receipt.originalSourceId !== row.sourceId ||
    !receipt.originalScheduledAt ||
    +receipt.originalScheduledAt !== +row.originalScheduledAt ||
    +receipt.scheduledAt !== +row.scheduledAt ||
    !sameIds(receipt.oldMessageIds, row.oldMessageIds) ||
    !validNativeObservationIds(receipt.newMessageIds)
  )
    throw new NativeRescheduleScopeChanged();
  const messages = await mtproto.getNativeSchedulePublishedMessages({
    ...access.accountCredentials(account),
    channel: { telegramChatId: row.telegramChatId },
    expectedTelegramUserId: row.telegramUserId,
    scheduledMessageIds: receipt.newMessageIds,
    checkpoint,
    signal,
  });
  signal.throwIfAborted();
  if (
    !messages ||
    messages.length !== receipt.newMessageIds.length ||
    messages.some((message) => message.isScheduled)
  )
    throw new NativeRescheduleScopeChanged();
  const ids = messages.map((message) => message.id);
  const bookedSecond = new Date(Math.floor(+row.scheduledAt / 1000) * 1000);
  const publishedAt = new Date(
    Math.max(...messages.map((message) => Date.parse(message.date ?? ''))),
  );
  if (
    !validNativeObservationIds(ids) ||
    !Number.isFinite(+publishedAt) ||
    publishedAt < bookedSecond ||
    !initialNativeScheduleMatches(
      post,
      { scheduledAt: publishedAt },
      ids,
      messages,
      (date) => date >= +bookedSecond,
    )
  )
    throw new NativeRescheduleScopeChanged();
  const projected = await prisma.$transaction(async (tx) => {
    signal.throwIfAborted();
    await tx.$executeRaw`SET LOCAL lock_timeout='100ms'`;
    await assertNativeRescheduleClaim(tx, row, false, false);
    await assertNativeRescheduleSource(tx, row);
    const now = await lockNativeObservationScope(tx, {
      postId: row.postId,
      workspaceId: row.workspaceId,
      channelId: row.channelId,
      telegramChatId: row.telegramChatId,
      telegramUserId: row.telegramUserId,
      sourceId: row.sourceId,
      accountUpdatedAt: account.updatedAt,
      scheduledAt: bookedSecond,
      timing: 'after',
    });
    await assertNativeAccountCredentialSnapshot(tx, row.workspaceId, account);
    if (publishedAt > now) throw new NativeRescheduleScopeChanged();
    const current = await tx.telegramManagedPost.findFirst({
      where: {
        id: row.postId,
        workspaceId: row.workspaceId,
        telegramChannelId: row.channelId,
        status: 'SCHEDULED',
        scheduledAt: row.originalScheduledAt,
        sourceId: row.sourceId,
        deliveryClaimOwner: owner,
        telegramScheduledMessageIds: { equals: row.oldMessageIds },
        telegramMessageIds: { isEmpty: true },
        nativeRecovery: {
          is: {
            owner,
            status: 'ACKED',
            scheduledAt: row.scheduledAt,
            sourceId: row.sourceId,
            newMessageIds: { equals: receipt.newMessageIds },
          },
        },
      },
    });
    if (
      !current ||
      +current.updatedAt !== +post.updatedAt ||
      managedPostScheduleContentHash(current) !==
        managedPostScheduleContentHash(post)
    )
      throw new NativeRescheduleScopeChanged();
    const admission = await tx.telegramManagedPostScheduleAdmission.findUnique({
      where: { postId: current.id },
    });
    if (
      admission &&
      (!admission.nativeBookedAt ||
        +admission.nativeBookedAt !== +row.scheduledAt ||
        admission.nativeSourceId !== row.sourceId)
    )
      throw new NativeRescheduleScopeChanged();
    await assertUniqueNativePublishedIdentity(tx, row, ids);
    const revision = new Date(Math.max(+now, +current.updatedAt + 1));
    const result = await tx.telegramManagedPost.update({
      where: {
        id: current.id,
        workspaceId: row.workspaceId,
        updatedAt: current.updatedAt,
        deliveryClaimOwner: owner,
      },
      data: {
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramLinkSource: 'AUTO',
        telegramIdVerifiedAt: now,
        telegramIdLastCheckedAt: now,
        publishedAt,
        scheduledAt: null,
        publicationSlotId: null,
        nativeTelegramChatId: row.telegramChatId,
        nativeTelegramUserId: row.telegramUserId,
        telegramScheduledMessageIds: [],
        telegramMessageIds: ids,
        telegramMessageUrls: ids.flatMap((messageId) => {
          const url = buildStableTelegramPostUrl({
            telegramChatId: row.telegramChatId,
            messageId,
          });
          return url ? [url] : [];
        }),
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
        lastError: null,
        lastTelegramSyncedAt: now,
        lastTelegramSyncNote:
          'Native replacement publication verified by exact Telegram update lineage.',
        updatedAt: revision,
      },
    });
    await port.projectPublishedAcknowledgement!(tx, row, result);
    await tx.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: row.id },
      data: {
        publishedMessageIds: ids,
        publishedAt,
        publicationVerifiedAt: now,
      },
    });
    await checkpointNativeReschedule(tx, row, {
      status: 'SUCCESS',
      resultRevision: result.updatedAt,
      newMessageIds: receipt.newMessageIds,
    });
    await releaseManagedPostSchedule(tx, current.id);
    return result;
  });
  port.publishWake();
  return projected;
}
