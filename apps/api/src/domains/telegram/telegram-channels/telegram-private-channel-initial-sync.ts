import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { PublicInfoAccountRateLimit } from './telegram-public-info-observation';
import { PublicChannelImportCooldown } from './telegram-public-channel-import-account';
import { readTelegramImportClock } from './telegram-import-operation-time';
import {
  currentInitialImportStage,
  nextInitialImportStage,
  hasPartialInitialSync,
  hasInitialImportSource,
  type InitialChannelImportState,
} from './telegram-initial-import-state';
import { runInitialImportStage } from './telegram-initial-import-stage-runner';
import {
  assertLivePrivateChannelImport,
  checkPrivateChannelImportClaim,
  PrivateChannelImportAccessRevoked,
  PrivateChannelImportClaimLost,
  type PrivateChannelImportClaim,
} from './telegram-private-channel-import-store';
import {
  advancePrivateInitialSync,
  checkpointPrivateInitialProgress,
  finishPrivateInitialSync,
  retryPrivateInitialSync,
} from './telegram-private-channel-initial-sync-store';

const MAX_ATTEMPTS = 3;

async function assertSource(
  db: Prisma.TransactionClient,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
  nowait = false,
) {
  if (
    claim.channelId !== state.channelId ||
    !state.telegramUserId ||
    !(await hasInitialImportSource(db, claim.workspaceId, state, nowait))
  )
    throw new PrivateChannelImportAccessRevoked();
}

export async function runPrivateInitialSync(
  prisma: PrismaService,
  prep: TelegramChannelImportPreparationService,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
  checkActive: () => void,
) {
  if (claim.stageAttempts > MAX_ATTEMPTS)
    throw new Error('Initial sync attempts exhausted');
  const stage = currentInitialImportStage(state);
  const beforeRemote = async (id: string) => {
    if (id !== state.accountId) throw new PrivateChannelImportAccessRevoked();
    await checkPrivateChannelImportClaim(prisma, claim);
    await assertSource(prisma, claim, state);
    const [account] = await prisma.$queryRaw<
      Array<{ retryAt: Date | null; now: Date }>
    >`SELECT GREATEST("manualSyncRetryAfter", "publicChannelImportRetryAfter") AS "retryAt", clock_timestamp() AT TIME ZONE 'UTC' AS now FROM "TelegramUserAccountIntegration" WHERE id=${id} AND "workspaceId"=${claim.workspaceId}`;
    if (account?.retryAt && account.retryAt > account.now)
      throw new PublicChannelImportCooldown(account.retryAt, false);
  };
  const assertLive = async (tx: Prisma.TransactionClient, id: string) => {
    if (id !== state.accountId) throw new PrivateChannelImportAccessRevoked();
    await assertLivePrivateChannelImport(tx, claim, true);
    await assertSource(tx, claim, state, true);
  };
  await runInitialImportStage({
    prisma,
    prep,
    state,
    workspaceId: claim.workspaceId,
    actorUserId: claim.actorUserId,
    checkActive,
    beforeRemote,
    assertLive,
    progress: (tx, patch) =>
      checkpointPrivateInitialProgress(tx, claim, state, patch),
    advance: async (tx, patch) => {
      const next = nextInitialImportStage(stage);
      if (!next) throw new PrivateChannelImportClaimLost();
      await advancePrivateInitialSync(tx, claim, {
        ...state,
        ...patch,
        stage: next,
      });
    },
    finish: (tx, available) =>
      finishPrivateInitialSync(
        tx,
        claim,
        available && !hasPartialInitialSync(state) ? 'SUCCESS' : 'FAILED',
      ),
  });
}

export async function recordPrivateInitialFailure(
  prisma: PrismaService,
  claim: PrivateChannelImportClaim,
  state: InitialChannelImportState,
  error: unknown,
) {
  if (error instanceof PrivateChannelImportClaimLost) return;
  const denied = error instanceof PrivateChannelImportAccessRevoked;
  const cooldown = error instanceof PublicChannelImportCooldown ? error : null;
  const wait = error instanceof PublicInfoAccountRateLimit ? error : null;
  const retry =
    !denied &&
    (cooldown?.attempted === false || claim.stageAttempts < MAX_ATTEMPTS);
  try {
    await prisma.$transaction(async (tx) => {
      if (denied) {
        await finishPrivateInitialSync(tx, claim, 'FAILED');
        return;
      }
      await assertLivePrivateChannelImport(tx, claim, true);
      await assertSource(tx, claim, state, true);
      if (
        wait &&
        wait.accountId === state.accountId &&
        wait.telegramUserId === state.telegramUserId
      ) {
        const now = await readTelegramImportClock(tx);
        const deadline = new Date(+now + wait.retryAfterMs);
        await tx.$executeRaw`UPDATE "TelegramUserAccountIntegration" SET "manualSyncRetryAfter"=GREATEST("manualSyncRetryAfter",${deadline}::timestamp) WHERE id=${state.accountId} AND "workspaceId"=${claim.workspaceId} AND "telegramUserId"=${state.telegramUserId}`;
      }
      if (retry) {
        await retryPrivateInitialSync(
          tx,
          claim,
          state,
          Math.max(
            wait?.retryAfterMs ??
              (getTelegramFloodWaitSeconds(error) ?? 0) * 1000,
            1000 * 2 ** Math.max(0, claim.stageAttempts - 1),
          ),
          cooldown?.retryAt,
          cooldown?.attempted === false,
        );
        return;
      }
      const stage = currentInitialImportStage(state);
      const next = nextInitialImportStage(stage);
      if (next)
        await advancePrivateInitialSync(tx, claim, {
          ...state,
          stage: next,
          failedStages: [...new Set([...(state.failedStages ?? []), stage])],
          ...(stage === 'INVITES' && {
            invitesCompleted: true,
            invitesPartial: true,
          }),
        });
      else await finishPrivateInitialSync(tx, claim, 'FAILED');
    });
  } catch (checkpointError) {
    if (checkpointError instanceof PrivateChannelImportClaimLost) return;
    if (checkpointError instanceof PrivateChannelImportAccessRevoked) {
      try {
        await prisma.$transaction((tx) =>
          finishPrivateInitialSync(tx, claim, 'FAILED'),
        );
      } catch (finalError) {
        if (!(finalError instanceof PrivateChannelImportClaimLost))
          throw finalError;
      }
      return;
    }
    throw checkpointError;
  }
}
