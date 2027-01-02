import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { zonedDateTimeToUtc } from '../telegram-ad-sales/domain/timezone';
import type {
  RunNotificationSummary,
  TelegramAiPostingAutopilotNotificationService,
} from './telegram-ai-posting-autopilot-notification.service';
import { mergeRunSummaries } from './telegram-ai-posting-autopilot-report-rollup';
import { readRunSummary } from './telegram-ai-posting-autopilot-run-progress';

/** Its own stage name: the ordinary report outbox never holds, joins or sends these rows. */
export const SHARED_BATCH_STAGE = 'SHARED_BATCH_REPORT';
export const SHARED_BATCH_RETRY_HOURS = 0.25;
/** Killed runs count too, so one broken channel cannot hold the report of the others forever. */
const MAX_CHANNEL_RUNS = 5;
/** The channel is done with the batch; its report waits, is being sent or was sent. */
const FINISHED = ['PENDING', 'SENDING', 'COMPLETED'];
/** An unfinished run already added up in a report: a re-enabled channel may still plan this batch. */
const REPORTED = 'REPORTED';
const DAY_MS = 86_400_000;
const CADENCE_DAYS = 20;
const TIMEZONE = 'Europe/Kyiv';
const WAIT_MS = 15 * 60_000;
const CLAIM_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;

const kyivDay = new Intl.DateTimeFormat('sv-SE', { timeZone: TIMEZONE });
const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);
const midnight = (day: number) => zonedDateTimeToUtc(dayKey(day), '00:00', TIMEZONE);

/** Local Kyiv dates, both inclusive. Channels with the same pair form one batch. */
export type AutopilotSharedBatch = { firstRunOn: string; firstThrough: string };

export type SharedBatchWindow = {
  key: string;
  batch: AutopilotSharedBatch;
  start: Date;
  /** Kyiv midnight after the last covered day. */
  end: Date;
  through: string;
  nextStart: Date;
};

/** What the channel run needs: the common horizon and the drafts earlier runs of the batch already tried. */
export type SharedBatchRun = { end: Date; through: string; triedPostIds: string[] };

const isDay = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  dayKey(Date.parse(value)) === value;

export function isAutopilotSharedBatch(value: unknown): value is AutopilotSharedBatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { firstRunOn, firstThrough } = value as Record<string, unknown>;
  if (!isDay(firstRunOn) || !isDay(firstThrough)) return false;
  const days = (Date.parse(firstThrough) - Date.parse(firstRunOn)) / DAY_MS;
  // The calendar serves 62 days at most; a month keeps every batch well inside.
  return days >= 0 && days <= 31;
}

/** The current batch of the channel, or the first one when it has not started yet. */
export function sharedBatchWindow(
  workspaceId: string,
  configuration: unknown,
  now: Date,
): SharedBatchWindow | null {
  const value = (configuration as { autopilotSharedBatch?: unknown } | null | undefined)
    ?.autopilotSharedBatch;
  if (!isAutopilotSharedBatch(value)) return null;
  const batch = { firstRunOn: value.firstRunOn, firstThrough: value.firstThrough };
  const first = Date.parse(batch.firstRunOn);
  const elapsedDays = (Date.parse(kyivDay.format(now)) - first) / DAY_MS;
  const shift = Math.max(0, Math.floor(elapsedDays / CADENCE_DAYS)) * CADENCE_DAYS * DAY_MS;
  const start = first + shift;
  const last = Date.parse(batch.firstThrough) + shift;
  return {
    key: `shared-batch:${workspaceId}:${dayKey(start)}:${dayKey(last)}`,
    batch,
    start: midnight(start),
    end: midnight(last + DAY_MS),
    through: dayKey(last),
    nextStart: midnight(start + CADENCE_DAYS * DAY_MS),
  };
}

/** Last Kyiv day before the first open slot; without a gap the whole horizon is covered. */
export function sharedBatchCoveredThrough(run: SharedBatchRun, firstGapAt?: string) {
  return firstGapAt
    ? dayKey(Date.parse(kyivDay.format(new Date(firstGapAt))) - DAY_MS)
    : run.through;
}

export const sharedBatchStage = ({ key, batch, end, nextStart }: SharedBatchWindow) => ({
  stages: {
    create: { stage: SHARED_BATCH_STAGE, status: 'WAITING', metadata: {
      sendId: key, batch, waitUntil: new Date(Math.min(+end, +nextStart)).toISOString(),
    } },
  },
});

/** Closes the channel's last run without a new result: a report that already holds it covers this row. */
export const closedSharedBatchRow = (window: SharedBatchWindow) => ({
  status: 'PENDING',
  startedAt: new Date(),
  metadata: { ...sharedBatchStage(window).stages.create.metadata, closed: true },
});

const ofBatch = (key: string) => ({
  stage: SHARED_BATCH_STAGE,
  metadata: { path: ['sendId'], equals: key },
});

/** Read under the channel lease: the same key is planned once, whoever asks again. */
export async function readSharedBatchProgress(
  prisma: PrismaService,
  { workspaceId, telegramChannelId }: { workspaceId: string; telegramChannelId: string },
  key: string,
) {
  const rows = await prisma.telegramAiPostingAutopilotStage.findMany({
    where: { ...ofBatch(key), run: { workspaceId, telegramChannelId } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, runId: true, status: true },
  });
  const tried = rows.length
    ? await prisma.telegramAiPostingAutopilotStage.findMany({
        where: { runId: { in: rows.map(({ runId }) => runId) }, postId: { not: null } },
        select: { postId: true },
      })
    : [];
  return {
    finished: rows.some(({ status }) => FINISHED.includes(status)),
    exhausted: rows.length >= MAX_CHANNEL_RUNS,
    /** The last run did not finish: when no other may follow, its row closes the channel. */
    openStageId: rows.filter(({ status }, index) =>
      index === rows.length - 1 && !FINISHED.includes(status) && status !== REPORTED)[0]?.id ?? null,
    lastRun: rows.length + 1 >= MAX_CHANNEL_RUNS,
    triedPostIds: tried.flatMap(({ postId }) => (postId ? [postId] : [])),
  };
}

/** After `waitUntil` no channel can join the batch any more, so its report waits for nobody. */
type BatchMeta = { sendId: string; batch: AutopilotSharedBatch; waitUntil: string };

class ClaimLost extends Error {}

/** One report per batch key, sent once every channel of the batch has finished. */
export class AutopilotSharedBatchReports {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: TelegramAiPostingAutopilotNotificationService,
  ) {}

  async flush() {
    const due = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: {
        stage: SHARED_BATCH_STAGE,
        // SENDING past its time belongs to a sender that died.
        status: { in: ['PENDING', 'SENDING'] },
        startedAt: { lte: new Date() },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { metadata: true, run: { select: { workspaceId: true } } },
    });
    const batches = new Map(
      due.map(({ metadata, run }) => {
        const meta = metadata as BatchMeta;
        return [meta.sendId, { ...meta, workspaceId: run.workspaceId }];
      }),
    );
    for (const batch of batches.values()) await this.deliver(batch);
  }

  private async deliver({ sendId, batch, waitUntil, workspaceId }: BatchMeta & { workspaceId: string }) {
    const rows = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: { ...ofBatch(sendId), run: { workspaceId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, runId: true, status: true, attempt: true, startedAt: true,
        run: { select: { telegramChannelId: true, summary: true, failureType: true } },
      },
    });
    const open = rows.filter(({ status }) => status !== 'COMPLETED' && status !== REPORTED);
    const ready = open.filter(({ status }) => FINISHED.includes(status));
    if (!ready.length) return;
    if (open.some(({ status, startedAt }) => status === 'SENDING' && +startedAt > Date.now())) return;
    const missing = Date.now() < Date.parse(waitUntil) && await this.prisma.telegramAiPostingSettings.findFirst({
      where: {
        workspaceId,
        telegramChannelId: {
          notIn: rows
            .filter(({ status }) => FINISHED.includes(status))
            .map(({ run }) => run.telegramChannelId),
        },
        autopilotEnabled: true,
        mode: 'AUTOPILOT',
        autopilotNextRunAt: { not: null },
        telegramChannel: { isActive: true },
        AND: (['firstRunOn', 'firstThrough'] as const).map((field) => ({
          configuration: { path: ['autopilotSharedBatch', field], equals: batch[field] },
        })),
      },
      select: { id: true },
    });
    const ids = ready.map(({ id }) => id);
    if (missing) {
      await this.prisma.telegramAiPostingAutopilotStage.updateMany({
        where: { id: { in: ids }, status: 'PENDING', startedAt: { lte: new Date() } },
        data: { startedAt: new Date(Date.now() + WAIT_MS) },
      });
      return;
    }
    // All rows or none: a sender that lost one row leaves the others to the report that took it.
    const claimed = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.telegramAiPostingAutopilotStage.updateMany({
        where: {
          id: { in: ids },
          OR: [{ status: 'PENDING' }, { status: 'SENDING', startedAt: { lte: new Date() } }],
        },
        data: { status: 'SENDING', startedAt: new Date(Date.now() + CLAIM_MS) },
      });
      if (claim.count !== ids.length) throw new ClaimLost();
      return true;
    }).catch((error: unknown) => {
      if (error instanceof ClaimLost) return false;
      throw error;
    });
    if (!claimed) return;
    // Row order is fixed, so a resend keeps the same first run: the delivery ledger drops a duplicate.
    const channels = new Map<string, typeof open>();
    for (const row of open)
      channels.set(row.run.telegramChannelId, [...(channels.get(row.run.telegramChannelId) ?? []), row]);
    const items: Parameters<typeof this.notifications.emitCombinedRunSummary>[1] = [];
    for (const [channelId, runs] of channels)
      items.push({
        channelId,
        runId: runs.at(-1)!.runId,
        result: await this.channelResult(workspaceId, channelId, runs),
      });
    const sent = (await this.notifications.emitCombinedRunSummary(workspaceId, items)) !== false;
    const attempt = Math.max(...open.map((row) => row.attempt));
    // One transaction: no other sender sees the report sent and a row it covered still waiting.
    await this.prisma.$transaction(async (tx) => {
      await tx.telegramAiPostingAutopilotStage.updateMany({
        where: { id: { in: ids } },
        data: sent
          ? { status: 'COMPLETED', completedAt: new Date() }
          : {
              status: 'PENDING',
              attempt: attempt + 1,
              startedAt: new Date(Date.now() + Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** (attempt - 1))),
            },
      });
      if (!sent) return;
      await tx.telegramAiPostingAutopilotStage.updateMany({
        where: {
          id: { in: open.map(({ id }) => id).filter((id) => !ids.includes(id)) },
          // A run that ended while the report was being sent keeps its own result.
          OR: [
            { status: { in: ['WAITING', 'RETRY'] } },
            { status: 'PENDING', metadata: { path: ['closed'], equals: true } },
          ],
        },
        data: { status: REPORTED, completedAt: new Date() },
      });
    });
  }

  private async channelResult(
    workspaceId: string,
    telegramChannelId: string,
    runs: { runId: string; run: { summary: Prisma.JsonValue; failureType: string | null } }[],
  ) {
    const summaries: RunNotificationSummary[] = [];
    for (const [index, { runId, run }] of runs.entries()) {
      const summary = await readRunSummary(this.prisma, {
        runId, workspaceId, telegramChannelId, summary: run.summary,
      });
      // A later run got past the errors of the earlier ones: only the last outcome is reported.
      const errors = index < runs.length - 1
        ? { errors: [], errorCount: 0, schedulingErrorCount: 0 }
        : run.summary ? {} : (() => {
            const code = run.failureType ?? 'RUN_INTERRUPTED';
            return { errors: [code], errorCount: 1 };
          })();
      summaries.push({ ...summary, ...errors });
    }
    return mergeRunSummaries(summaries);
  }
}
