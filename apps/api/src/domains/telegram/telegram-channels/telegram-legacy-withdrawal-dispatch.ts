import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { TelegramScheduledMessage } from '@api/telegram/shared/mtproto/telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { ScheduledCancellationRejected } from '@api/telegram/shared/mtproto/telegram-scheduled-cancellation-ack';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  legacyBotTarget,
  projectLegacyWithdrawal,
} from './telegram-legacy-withdrawal-projection';

export const withdrawalDigest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function originalSnapshot(
  queue: TelegramScheduledMessage[],
  ids: string[],
  planned: number,
) {
  const byId = new Map(queue.map((message) => [message.id, message]));
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    byId.size !== queue.length
  )
    throw new ConflictException('The original scheduled IDs are ambiguous.');
  return ids.map((id) => {
    const message = byId.get(id);
    if (
      !message?.date ||
      !message.cancellationPayload ||
      Math.floor(new Date(message.date).getTime() / 1000) !== planned
    )
      throw new ConflictException(
        'The original scheduled message cannot be verified.',
      );
    return { id, date: message.date, payload: message.cancellationPayload };
  });
}

export async function dispatchPreparedLegacyWithdrawal(
  prisma: PrismaService,
  mtproto: TelegramMtprotoClient,
  params: {
    post: TelegramManagedPost;
    owner: string;
    owned: Prisma.TelegramManagedPostWhereInput;
    claimedRevision: Date;
    deadline: Date;
    prepared: Prisma.InputJsonObject;
    target: ReturnType<typeof legacyBotTarget>;
    original: unknown;
    approvedFingerprint: string;
    telegramUserId: string;
    telegramChatId: string;
    credentials: Pick<
      Parameters<TelegramMtprotoClient['deleteScheduledPost']>[0],
      'apiId' | 'apiHash' | 'session'
    >;
    channel: NonNullable<
      Parameters<TelegramMtprotoClient['deleteScheduledPost']>[0]['channel']
    >;
    beforeDelete?: () => Promise<void>;
  },
) {
  const {
    post,
    owner,
    owned,
    claimedRevision,
    deadline,
    prepared,
    target,
    original,
    approvedFingerprint,
    telegramUserId,
    telegramChatId,
    credentials,
    channel,
    beforeDelete,
  } = params;
  const postId = post.id;
  const dispatching = { ...prepared, outcome: 'DISPATCHING' };
  const transition = async (
    before: Prisma.InputJsonObject,
    after: Prisma.InputJsonObject,
    db: Prisma.TransactionClient = prisma,
  ) => {
    const result = await db.telegramManagedPostLegacyWithdrawal.updateMany({
      where: { postId, owner, evidence: { equals: before } },
      data: { evidence: after },
    });
    if (result.count !== 1)
      throw new ConflictException('The withdrawal journal changed.');
  };
  let acknowledged: Prisma.InputJsonObject | undefined;
  try {
    await mtproto.deleteScheduledPost({
      ...credentials,
      channel,
      messageIds: post.telegramScheduledMessageIds,
      scheduleAt: deadline,
      beforeDelete,
      verifyBeforeDelete: (queue) => {
        const snapshot = originalSnapshot(
          queue,
          post.telegramScheduledMessageIds,
          deadline.getTime() / 1000,
        );
        if (
          !isDeepStrictEqual(snapshot, original) ||
          withdrawalDigest([
            post.sourceId,
            telegramUserId,
            telegramChatId,
            snapshot,
          ]) !== approvedFingerprint
        )
          throw new ConflictException(
            'The original Telegram snapshot changed before deletion.',
          );
      },
      operatorWithdrawal: {
        telegramUserId,
        markDispatching: () =>
          prisma.$transaction(async (tx) => {
            const fenced = await tx.telegramManagedPost.updateMany({
              where: owned,
              data: { updatedAt: claimedRevision },
            });
            if (fenced.count !== 1)
              throw new ConflictException(
                'The operator withdrawal claim changed.',
              );
            await transition(prepared, dispatching, tx);
          }),
        recordNotDispatched: () => transition(dispatching, prepared),
        recordDeletionAck: async () => {
          const receipt = {
            ...prepared,
            outcome: 'ACKED',
            receipt: {
              peer: telegramChatId,
              scheduledIds: post.telegramScheduledMessageIds,
              receivedAt: new Date().toISOString(),
              sentMessagesPresent: false,
            },
          };
          await transition(dispatching, receipt);
          acknowledged = receipt;
        },
      },
    });
  } catch (error) {
    if (error instanceof ScheduledCancellationRejected)
      await transition(dispatching, {
        ...prepared,
        outcome: 'REJECTED',
        receipt: {
          code: 'CHAT_ADMIN_REQUIRED',
          receivedAt: new Date().toISOString(),
        },
      });
    throw new ConflictException(
      'Telegram withdrawal could not be confirmed. Verify the retained claim and intent.',
    );
  }

  if (!acknowledged)
    throw new ConflictException(
      'The withdrawal has no durable acknowledgement.',
    );
  return projectLegacyWithdrawal(
    prisma,
    post,
    deadline,
    owned,
    owner,
    acknowledged,
    target,
  );
}
