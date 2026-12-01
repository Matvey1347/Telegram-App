import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { decodeAiPostingRunPublications } from './telegram-ai-posting-run-data';
import type { TelegramAiPostingRunProgress, TelegramAiPostingRunProgressRead } from '@telegram-system/shared';

export const AI_POSTING_STALE_RUN_MS = 30 * 60_000;
export const AI_POSTING_BACKGROUND_STALE_RUN_MS = 4 * 60_000;
export const AI_POSTING_BACKGROUND_RUN_FILTER = {
  publications: { path: ['background'], equals: true },
};
export class TelegramAiPostingRunStopped extends Error {}

export type TelegramAiPostingProgress = {
  stage: string;
  runId?: string;
  publicationIndex?: number;
  attempt?: number;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'MISSING';
  publication?: unknown;
};

export function createTelegramAiPostingProgress(
  count: number,
  runId: string,
  onProgress?: (event: TelegramAiPostingProgress, current: number, total: number) => void,
) {
  const snapshot: TelegramAiPostingRunProgress = {
    count, current: 0, total: 1 + count * 8, complete: 0, failed: false,
    publicationIndex: 0, processed: 0, stages: {},
  };
  const settledPublications = new Set<number>();
  const activeStages = new Map<number, { stage: string; attempt?: number }>();
  function emit(event: Omit<TelegramAiPostingProgress, 'runId'>) {
    const { stage, status, publicationIndex, attempt } = event;
    if (publicationIndex !== undefined) {
      if (stage === 'publication') settledPublications.add(publicationIndex);
      activeStages.delete(publicationIndex);
      if (status === 'RUNNING' && stage !== 'publication')
        activeStages.set(publicationIndex, { stage, attempt });
    }
    snapshot.processed = settledPublications.size;
    const active = [...activeStages.entries()].at(-1);
    const display = active?.[1] ?? {
      stage: stage === 'publication' && status === 'FAILED' ? 'slot-failed' : stage,
      attempt,
    };
    snapshot.stage = display.stage;
    if (display.attempt === undefined) delete snapshot.attempt;
    else snapshot.attempt = display.attempt;
    snapshot.publicationIndex = active?.[0] ?? publicationIndex ?? snapshot.publicationIndex;
    if (stage === 'planning') {
      for (let index = 0; index < count; index++)
        snapshot.stages[`${index}:planning`] = status;
    } else if (stage !== 'publication') {
      snapshot.stages[`${publicationIndex ?? 0}:${stage}`] = status;
    }
    if (status === 'COMPLETED' && stage === 'image') snapshot.complete++;
    if (status !== 'RUNNING' && stage !== 'publication') snapshot.current++;
    snapshot.failed = Object.values(snapshot.stages).includes('FAILED');
    onProgress?.({ ...event, runId }, snapshot.current, snapshot.total);
  }
  return { snapshot, emit };
}

export function serializeTelegramAiPostingRunProgress(run: {
  status: string;
  updatedAt?: Date;
  requestedCount: number;
  publications: unknown;
}): TelegramAiPostingRunProgressRead {
  if (run.status !== 'RUNNING') return { status: run.status };
  const stored = run.publications as { progress?: TelegramAiPostingRunProgress; background?: boolean; items?: unknown[] } | null;
  const staleAfter = stored?.background ? AI_POSTING_BACKGROUND_STALE_RUN_MS : AI_POSTING_STALE_RUN_MS;
  if (run.updatedAt && Date.now() - run.updatedAt.getTime() >= staleAfter)
    return { status: 'INTERRUPTED' };
  return {
    status: run.status,
    ...(run.updatedAt ? { updatedAt: run.updatedAt.toISOString() } : {}),
    ...(stored?.background ? { canStop: true, preparedCount: stored.items?.length ?? 0 } : {}),
    progress: stored?.progress ?? {
      ...createTelegramAiPostingProgress(run.requestedCount, '').snapshot,
      ...(stored?.background ? { stage: 'sources' } : {}),
    },
  };
}

type RecoverableRun = {
  id: string;
  status: string;
  updatedAt: Date;
  requestedCount: number;
  publications: Prisma.JsonValue;
  failures: Prisma.JsonValue;
  version: number;
};

export async function recoverInterruptedAiPostingRun(
  db: Pick<Prisma.TransactionClient, 'telegramAiPostingTestRun'>,
  scope: { workspaceId: string; telegramChannelId: string },
  run: RecoverableRun,
) {
  const stored = run.publications as { background?: boolean; plannedSlots?: Prisma.InputJsonObject[] } | null;
  if (!stored?.background || serializeTelegramAiPostingRunProgress(run).status !== 'INTERRUPTED' || run.status !== 'RUNNING')
    return null;

  const { publications } = decodeAiPostingRunPublications(run.publications);
  const knownFailures = Array.isArray(run.failures) ? run.failures : [];
  const settled = new Set([...publications, ...knownFailures].flatMap((item) =>
    item && typeof item === 'object' && 'publicationIndex' in item ? [item.publicationIndex] : [],
  ));
  const interruptedSlots = Array.from({ length: run.requestedCount }, (_, publicationIndex) => ({
    ...stored.plannedSlots?.[publicationIndex], publicationIndex,
  })).filter(({ publicationIndex }) => !settled.has(publicationIndex));
  const failures = [...knownFailures, ...interruptedSlots.map((slot) => ({
    ...slot, code: 'AI_POSTING_GENERATION_INTERRUPTED', retryText: true,
  }))] as Prisma.InputJsonArray;
  const changed = await db.telegramAiPostingTestRun.updateMany({
    where: { ...scope, id: run.id, status: 'RUNNING', version: run.version, updatedAt: run.updatedAt },
    data: { status: 'INTERRUPTED', failures, version: { increment: 1 } },
  });
  return changed.count ? { status: 'INTERRUPTED', version: run.version + 1, failures } : null;
}

export async function readTelegramAiPostingRunProgress(
  db: Pick<Prisma.TransactionClient, 'telegramAiPostingTestRun'>,
  scope: { workspaceId: string; telegramChannelId: string },
  runId: string,
) {
  const lookup = () => db.telegramAiPostingTestRun.findFirst({
    where: { ...scope, id: runId },
    select: { id: true, status: true, version: true, updatedAt: true, requestedCount: true, publications: true, failures: true },
  });
  let run = await lookup();
  if (run?.status === 'RUNNING' && (run.publications as { background?: boolean } | null)?.background &&
    serializeTelegramAiPostingRunProgress(run).status === 'INTERRUPTED') {
    const recovered = await recoverInterruptedAiPostingRun(db, scope, run);
    if (recovered) return { status: recovered.status };
    run = await lookup();
  }
  if (!run) throw new NotFoundException('AI Posting test run not found');
  return serializeTelegramAiPostingRunProgress(run);
}
