import { ContextIdFactory, type ModuleRef } from '@nestjs/core';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { recoverAcknowledgedNativeReplacement } from './telegram-managed-post-native-replacement';
import { readTelegramImportClock } from './telegram-import-operation-time';
import {
  assertNativeRescheduleClaim,
  assertNativeRescheduleSource,
  nativeRescheduleOwner,
  NativeRescheduleScopeChanged,
  type NativeRescheduleClaim,
} from './telegram-native-reschedule-store';

/** A positive saved ACK authorizes an exact readback, never another schedule or cancellation. */
export async function recoverRelatedNativeAcknowledgement(
  prisma: PrismaService,
  moduleRef: ModuleRef,
  row: NativeRescheduleClaim,
  signal: AbortSignal,
) {
  const owner = nativeRescheduleOwner(row.id);
  const context = ContextIdFactory.create();
  moduleRef.registerRequestByContextId(
    {
      headers: { 'x-workspace-id': row.workspaceId },
      user: { sub: row.actorUserId },
    },
    context,
  );
  const [access, mtproto] = await Promise.all([
    moduleRef.resolve(TelegramChannelAccessService, context, { strict: false }),
    moduleRef.resolve(TelegramMtprotoClient, context, { strict: false }),
  ]);
  const account = await access.connectedAccount(
    row.workspaceId,
    row.channelId,
    row.sourceId,
  );
  if (account.telegramUserId !== row.telegramUserId)
    throw new NativeRescheduleScopeChanged();
  const post = await prisma.$transaction(async (tx) => {
    signal.throwIfAborted();
    await assertNativeRescheduleClaim(tx, row, false, false);
    await assertNativeRescheduleSource(tx, row);
    const now = await readTelegramImportClock(tx);
    const current = await tx.telegramManagedPost.findFirst({
      where: {
        id: row.postId,
        workspaceId: row.workspaceId,
        telegramChannelId: row.channelId,
        status: 'SCHEDULED',
        scheduledAt: row.originalScheduledAt,
        sourceId: row.sourceId,
        telegramScheduledMessageIds: { equals: row.oldMessageIds },
        nativeRecovery: {
          is: {
            owner,
            status: 'ACKED',
            scheduledAt: row.scheduledAt,
            sourceId: row.sourceId,
          },
        },
        OR: [{ deliveryClaimOwner: null }, { deliveryClaimOwner: owner }],
      },
    });
    if (!current) throw new NativeRescheduleScopeChanged();
    const claimed = await tx.telegramManagedPost.updateMany({
      where: {
        id: current.id,
        updatedAt: current.updatedAt,
        deliveryClaimOwner: current.deliveryClaimOwner,
      },
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date(+now + 120_000),
        updatedAt: current.updatedAt,
      },
    });
    if (claimed.count !== 1) throw new NativeRescheduleScopeChanged();
    return {
      ...current,
      deliveryClaimOwner: owner,
      deliveryClaimExpiresAt: new Date(+now + 120_000),
    };
  });
  const queue = await mtproto.getScheduledHistory({
    ...access.accountCredentials(account),
    channel: { telegramChatId: row.telegramChatId },
    readOnly: true,
    expectedTelegramUserId: row.telegramUserId,
    signal,
  });
  signal.throwIfAborted();
  const recovered = await recoverAcknowledgedNativeReplacement({
    prisma,
    post,
    owner,
    queuesBySource: new Map([[row.sourceId, queue]]),
    beforeProjection: async (tx) => {
      signal.throwIfAborted();
      await assertNativeRescheduleClaim(tx, row, false, false);
      await assertNativeRescheduleSource(tx, row);
    },
  });
  if (!recovered) throw new NativeRescheduleScopeChanged();
}
