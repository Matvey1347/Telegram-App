import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import {
  currentInitialImportStage,
  type InitialChannelImportState,
} from './telegram-initial-import-state';

type Progress = Pick<
  InitialChannelImportState,
  'metricsProcessed' | 'historyProcessed' | 'invitesProcessed'
>;
type StageInput = {
  prisma: PrismaService;
  prep: Pick<
    TelegramChannelImportPreparationService,
    'runInitialImportBackfillStage'
  >;
  state: InitialChannelImportState;
  workspaceId: string;
  actorUserId: string;
  checkActive(): void;
  beforeRemote(sourceId: string): Promise<void>;
  assertLive(tx: Prisma.TransactionClient, sourceId: string): Promise<void>;
  progress(tx: Prisma.TransactionClient, patch: Progress): Promise<void>;
  advance(
    tx: Prisma.TransactionClient,
    patch?: Partial<InitialChannelImportState>,
  ): Promise<void>;
  finish(tx: Prisma.TransactionClient, available: boolean): Promise<void>;
};

/** One bounded, independently checkpointed stage for either public or private channel admission. */
export async function runInitialImportStage(input: StageInput) {
  const { prep, state, workspaceId, actorUserId } = input;
  const stage = currentInitialImportStage(state);
  const controller = new AbortController();
  let committed = false;
  const checkActive = () => {
    controller.signal.throwIfAborted();
    input.checkActive();
  };
  const guard = {
    expectedChatId: state.telegramChatId,
    signal: controller.signal,
    beforeRemote: async (id: string) => {
      checkActive();
      await input.beforeRemote(id);
      checkActive();
    },
    assertLive: async (tx: Prisma.TransactionClient, id: string) => {
      checkActive();
      await input.assertLive(tx, id);
      checkActive();
    },
  };
  const advance = async (
    tx: Prisma.TransactionClient,
    patch: Partial<InitialChannelImportState> = {},
  ) => {
    checkActive();
    await input.advance(tx, patch);
    committed = true;
  };
  const progress = (tx: Prisma.TransactionClient, patch: Progress) => {
    checkActive();
    return input.progress(tx, patch);
  };
  const frozenDate = (value: string | null | undefined) =>
    value === undefined ? undefined : value === null ? null : new Date(value);
  const stagePromise = prep.runInitialImportBackfillStage(
    stage,
    {
      userId: actorUserId,
      workspaceId,
      channelId: state.channelId,
      accountId: state.accountId,
    },
    stage === 'BROADCAST_STATS'
      ? {
          actorUserId,
          beforeRemote: () => guard.beforeRemote(state.accountId),
          assertLive: (tx) => guard.assertLive(tx, state.accountId),
          onCommitted: async (tx, observation) => {
            checkActive();
            await input.finish(tx, observation.available);
            committed = true;
          },
        }
      : undefined,
    state.telegramChatId,
    stage === 'METRICS'
      ? {
          ...guard,
          onChunkCommitted: (tx, p) =>
            progress(tx, { metricsProcessed: p.processedPosts }),
          onCommitted: (tx, p) =>
            advance(tx, {
              metricsProcessed: p.processedPosts,
              ...(p.imageUrlsFailed > 0 && { metricsPartial: true }),
            }),
        }
      : undefined,
    stage === 'HISTORY'
      ? {
          ...guard,
          postsFrom: frozenDate(state.postsFrom),
          onChunkCommitted: (tx, points) =>
            progress(tx, { historyProcessed: points }),
          onCommitted: (tx, points) =>
            advance(tx, { historyProcessed: points }),
        }
      : undefined,
    stage === 'INVITES'
      ? {
          ...guard,
          createdFrom: frozenDate(state.inviteLinksCreatedFrom),
          onChunkCommitted: (tx, p) =>
            progress(tx, { invitesProcessed: p.processedLinks }),
          onCommitted: (tx, p, partial) =>
            advance(tx, {
              invitesProcessed: p.processedLinks,
              invitesCompleted: true,
              ...(partial && { invitesPartial: true }),
            }),
        }
      : undefined,
  );
  let timer: NodeJS.Timeout | undefined;
  const result = await Promise.race([
    stagePromise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Initial synchronization deadline reached'));
      }, 90_000);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
  if (committed) return;
  if (
    result &&
    typeof result === 'object' &&
    'success' in result &&
    result.success === false
  )
    throw new Error('Initial synchronization stage was unsuccessful');
  if (stage !== 'OLDER_METRICS')
    throw new Error(
      'Initial synchronization stage returned without a committed receipt',
    );
  await input.prisma.$transaction(async (tx) => {
    await guard.assertLive(tx, state.accountId);
    await advance(tx);
  });
}
