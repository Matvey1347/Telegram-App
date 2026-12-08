import { Prisma } from '@prisma/client';
import type { InitialChannelImportState } from './telegram-initial-import-state';
import {
  assertLivePrivateChannelImport,
  PrivateChannelImportClaimLost,
  prunePrivateChannelImportHistory,
  type PrivateChannelImportClaim,
} from './telegram-private-channel-import-store';

function owned(claim: PrivateChannelImportClaim, now: Date) {
  return {
    id: claim.id,
    workspaceId: claim.workspaceId,
    actorUserId: claim.actorUserId,
    status: 'RUNNING' as const,
    claimToken: claim.claimToken,
    dueAt: { gt: now },
    expiresAt: { gt: now },
  };
}

export async function beginPrivateInitialSync(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
) {
  const now = await assertLivePrivateChannelImport(tx, claim, true);
  const changed = await tx.telegramPrivateChannelImportOperation.updateMany({
    where: {
      ...owned(claim, now),
      requestedInitialSync: true,
      initialSync: { equals: Prisma.DbNull },
    },
    data: {
      channelId: state.channelId,
      initialSync: state,
      status: 'PENDING',
      dueAt: now,
      claimToken: null,
      stageAttempts: 0,
      errorCode: null,
      inviteEncrypted: null,
      inviteIv: null,
      inviteAuthTag: null,
      updatedAt: now,
    },
  });
  if (changed.count !== 1) throw new PrivateChannelImportClaimLost();
}

export async function checkpointPrivateInitialProgress(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
  patch: Pick<
    InitialChannelImportState,
    'metricsProcessed' | 'historyProcessed' | 'invitesProcessed'
  >,
) {
  const now = await assertLivePrivateChannelImport(tx, claim, true);
  const changed = await tx.telegramPrivateChannelImportOperation.updateMany({
    where: {
      ...owned(claim, now),
      channelId: state.channelId,
      stageAttempts: claim.stageAttempts,
    },
    data: { initialSync: { ...state, ...patch }, updatedAt: now },
  });
  if (changed.count !== 1) throw new PrivateChannelImportClaimLost();
}

export async function advancePrivateInitialSync(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
) {
  const now = await assertLivePrivateChannelImport(tx, claim, true);
  const changed = await tx.telegramPrivateChannelImportOperation.updateMany({
    where: {
      ...owned(claim, now),
      channelId: state.channelId,
      stageAttempts: claim.stageAttempts,
    },
    data: {
      initialSync: state,
      status: 'PENDING',
      dueAt: now,
      claimToken: null,
      stageAttempts: 0,
      updatedAt: now,
    },
  });
  if (changed.count !== 1) throw new PrivateChannelImportClaimLost();
}

export async function retryPrivateInitialSync(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
  delayMs: number,
  retryAt?: Date,
  refund = false,
) {
  const now = await assertLivePrivateChannelImport(tx, claim, true);
  const changed = await tx.telegramPrivateChannelImportOperation.updateMany({
    where: {
      ...owned(claim, now),
      channelId: state.channelId,
      stageAttempts: claim.stageAttempts,
    },
    data: {
      status: 'PENDING',
      claimToken: null,
      dueAt: new Date(
        Math.min(
          +claim.expiresAt,
          Math.max(+now + delayMs, retryAt ? +retryAt : 0),
        ),
      ),
      ...(refund && { stageAttempts: { decrement: 1 } }),
      updatedAt: now,
    },
  });
  if (changed.count !== 1) throw new PrivateChannelImportClaimLost();
}

export async function finishPrivateInitialSync(
  tx: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  result: 'SUCCESS' | 'FAILED',
) {
  const now = await assertLivePrivateChannelImport(
    tx,
    claim,
    result === 'SUCCESS',
  );
  const changed = await tx.telegramPrivateChannelImportOperation.updateMany({
    where: {
      ...owned(claim, now),
      channelId: claim.channelId,
      requestedInitialSync: true,
    },
    data: {
      status: 'SUCCESS',
      initialSync: Prisma.DbNull,
      initialSyncResult: result,
      claimToken: null,
      dueAt: null,
      errorCode: null,
      updatedAt: now,
    },
  });
  if (changed.count !== 1) throw new PrivateChannelImportClaimLost();
  await prunePrivateChannelImportHistory(
    tx,
    { workspaceId: claim.workspaceId, actorUserId: claim.actorUserId },
    now,
  );
}
