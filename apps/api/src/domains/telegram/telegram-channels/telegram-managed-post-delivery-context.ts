import { managedPostDeliveryEligibility } from './managed-post-delivery-eligibility';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, TelegramSourceType } from '@prisma/client';
import type { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  assertLivePostBatchClaim,
  type PostBatchLeaseRow,
} from './telegram-post-batch-claim-lease.service';

type BatchDelivery = PostBatchLeaseRow & {
  channelId: string;
  sourceId: string;
  sourceType: TelegramSourceType;
};

export const managedPostDeliveryContext = new AsyncLocalStorage<{
  postId: string;
  owner: string;
  signal: AbortSignal;
  batch?: BatchDelivery;
}>();

/** Fence a batch projection in the same transaction as its business write. */
export async function assertManagedPostBatchDeliveryActive(
  tx: Prisma.TransactionClient,
  postId: string,
) {
  const context = managedPostDeliveryContext.getStore();
  if (!context?.batch) return;
  context.signal.throwIfAborted();
  if (context.postId !== postId || context.owner !== context.batch.claimOwner)
    throw new Error('Publication context mismatch');
  const { batch } = context;
  const { now } = await assertLivePostBatchClaim(tx, batch, 'PUBLISHING');
  const owned = await tx.telegramManagedPost.count({
    where: {
      id: postId,
      workspaceId: batch.workspaceId,
      telegramChannelId: batch.channelId,
      status: 'PUBLISHING',
      scheduleMode: 'BATCH',
      deliveryClaimOwner: context.owner,
      deliveryClaimExpiresAt: { gt: now },
      postBatchDelivery: { is: { id: batch.id, claimOwner: context.owner } },
    },
  });
  context.signal.throwIfAborted();
  if (owned !== 1)
    throw new Error('Publication ownership expired before dispatch');
}

/** Recheck the batch claim before committing a terminal managed-post write. */
export async function assertManagedPostBatchClaimActive(
  tx: Prisma.TransactionClient,
  postId: string,
) {
  const context = managedPostDeliveryContext.getStore();
  if (!context?.batch) return;
  context.signal.throwIfAborted();
  if (context.postId !== postId || context.owner !== context.batch.claimOwner)
    throw new Error('Publication context mismatch');
  await assertLivePostBatchClaim(tx, context.batch, 'PUBLISHING');
  context.signal.throwIfAborted();
}

/** Fences a preflight that resumes after its dispatcher deadline or process lease. */
export async function assertManagedPostDeliveryActive(
  prisma: PrismaService,
  postId: string,
) {
  const context = managedPostDeliveryContext.getStore();
  if (!context) return;
  if (context.batch)
    return prisma.$transaction((tx) =>
      assertManagedPostBatchDeliveryActive(tx, postId),
    );
  context.signal.throwIfAborted();
  if (context.postId !== postId)
    throw new Error('Publication context mismatch');
  const owned = await prisma.telegramManagedPost.count({
    where: {
      id: postId,
      status: 'PUBLISHING',
      AND: [managedPostDeliveryEligibility(new Date())],
      deliveryClaimOwner: context.owner,
      deliveryClaimExpiresAt: { gt: new Date() },
    },
  });
  context.signal.throwIfAborted();
  if (owned !== 1)
    throw new Error('Publication ownership expired before dispatch');
}

/** Every returned message must be the complete ordered durable operation plan. */
export async function assertManagedPostBatchPublicationProjection(
  tx: Prisma.TransactionClient,
  postId: string,
  messageIds: string[],
) {
  const batch = managedPostDeliveryContext.getStore()?.batch;
  if (!batch) return;
  await assertManagedPostBatchDeliveryActive(tx, postId);
  const rows = await tx.telegramManagedPostSendOperation.findMany({
    where: {
      postId,
      workspaceId: batch.workspaceId,
      channelId: batch.channelId,
    },
    orderBy: { ordinal: 'asc' },
    select: {
      ordinal: true,
      status: true,
      sourceId: true,
      sourceType: true,
      messageIds: true,
    },
  });
  const acknowledged = rows.flatMap((row) => row.messageIds);
  if (
    !rows.length ||
    rows.some(
      (row, index) =>
        row.ordinal !== index ||
        row.status !== 'ACKED' ||
        row.sourceId !== batch.sourceId ||
        row.sourceType !== batch.sourceType,
    ) ||
    acknowledged.length !== messageIds.length ||
    acknowledged.some((id, index) => id !== messageIds[index])
  )
    throw new Error(
      'Post batch publication journal does not prove the complete message plan',
    );
  managedPostDeliveryContext.getStore()?.signal.throwIfAborted();
}

/** A batch uses the same context for preparation, failure and effect projection. */
export function managedPostBatchCheckpoints(postId: string) {
  if (!managedPostDeliveryContext.getStore()?.batch) return undefined;
  const fence = (tx: Prisma.TransactionClient) =>
    assertManagedPostBatchDeliveryActive(tx, postId);
  return { beforePreparationPersist: fence, beforeFailurePersist: fence };
}

export function restrictManagedPostBatchSources<
  T extends {
    sourceId: string;
    sourceType: TelegramSourceType;
  },
>(sources: T[]) {
  const batch = managedPostDeliveryContext.getStore()?.batch;
  return batch
    ? sources.filter(
        (source) =>
          source.sourceId === batch.sourceId &&
          source.sourceType === batch.sourceType,
      )
    : sources;
}

export function callManagedPostBot<T>(
  client: TelegramBotApiClient,
  token: string,
  method: string,
  body: Record<string, unknown>,
) {
  const signal = managedPostDeliveryContext.getStore()?.signal;
  return signal
    ? client.call<T>(token, method, body, 'POST', signal)
    : client.call<T>(token, method, body);
}

export function editManagedPostBotMarkup(
  client: TelegramBotApiClient,
  token: string,
  payload: Parameters<TelegramBotApiClient['editMessageReplyMarkup']>[1],
) {
  const signal = managedPostDeliveryContext.getStore()?.signal;
  return signal
    ? client.editMessageReplyMarkup(token, payload, signal)
    : client.editMessageReplyMarkup(token, payload);
}
