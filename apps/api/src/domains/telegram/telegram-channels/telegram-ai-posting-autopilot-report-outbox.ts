import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AUTOPILOT_LEASE_MS } from './telegram-ai-posting-autopilot-policy';
import type {
  RunNotificationSummary,
  TelegramAiPostingAutopilotNotificationService,
} from './telegram-ai-posting-autopilot-notification.service';
import {
  holdsTopUpReport,
  mergeRunSummaries,
  needsOwnerNow,
  TOP_UP_REPORT_MAX_WAIT_MS,
} from './telegram-ai-posting-autopilot-report-rollup';
import { SHARED_BATCH_STAGE } from './telegram-ai-posting-autopilot-shared-batch';
import { hasKilledRunWork, readRunSummary } from './telegram-ai-posting-autopilot-run-progress';

/** How long finished channels wait for a slow one before their report goes out. */
export const REPORT_WAIT_MS = 15 * 60_000;
/** How long one sender owns a report before another may retry it. */
const CLAIM_MS = 5 * 60_000;
const MAX_RETRY_DELAY_MS = 60 * 60_000;
export const REPORT_STAGE = 'REPORT';

/** `parked`: this channel is finished and waits for the other channels of its workspace. */
type ReportMeta = { batchId?: string; sendId?: string; release?: boolean; parked?: boolean };

/** Created with the run, so the batch knows which channels are still working. */
export function waitingReportStage(batchId: string) {
  return {
    stages: {
      create: { stage: REPORT_STAGE, status: 'WAITING', metadata: { batchId } },
    },
  };
}

const reportRowSelect = {
  id: true,
  runId: true,
  status: true,
  attempt: true,
  startedAt: true,
  createdAt: true,
  metadata: true,
  run: { select: { workspaceId: true, telegramChannelId: true, summary: true } },
} as const;

type ReportRow = {
  id: string;
  runId: string;
  status: string;
  attempt: number;
  startedAt: Date;
  createdAt: Date;
  metadata: unknown;
  run: { workspaceId: string; telegramChannelId: string; summary: unknown };
};

class ReportClaimLost extends Error {}

function openStages() {
  return {
    stage: REPORT_STAGE,
    OR: [
      { status: 'PENDING' },
      // An older waiting channel died with its process.
      {
        status: 'WAITING',
        createdAt: { gte: new Date(Date.now() - AUTOPILOT_LEASE_MS) },
      },
    ],
  };
}

/**
 * Delivers one report per workspace and batch from the stored channel results.
 * `startedAt` of a pending stage is the earliest time it may be sent.
 */
export class AutopilotReportOutbox {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: TelegramAiPostingAutopilotNotificationService,
  ) {}

  async nextAttemptAt() {
    const row = await this.prisma.telegramAiPostingAutopilotStage.findFirst({
      where: {
        OR: [
          { stage: REPORT_STAGE, status: 'PENDING' },
          { stage: SHARED_BATCH_STAGE, status: { in: ['PENDING', 'SENDING'] } },
        ],
      },
      orderBy: { startedAt: 'asc' },
      select: { startedAt: true },
    });
    if (!row) return null;
    return new Date(Math.max(+row.startedAt, Date.now() + 60_000));
  }

  async flush() {
    const rows = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: openStages(),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: reportRowSelect,
    });
    const groups = new Map<string, typeof rows>();
    for (const row of rows) {
      const meta = row.metadata as ReportMeta | null;
      // Each parked row keeps its own check time: a newer one never delays an older one.
      if (meta?.parked && +row.startedAt > Date.now()) continue;
      const key = `${row.run.workspaceId}:${meta?.sendId ?? (meta?.parked ? 'parked' : meta?.batchId)}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const group of groups.values()) {
      // A killed run released on its own has no stored summary.
      for (const row of group)
        if (row.status === 'PENDING')
          row.run.summary = await readRunSummary(this.prisma, { ...row.run, runId: row.runId });
      await this.deliver(group);
    }
  }

  /**
   * A run that failed outright saves no result, so its channel's held runs are
   * reported now rather than waiting for a successful run.
   */
  async release(workspaceId: string, telegramChannelId: string) {
    // The failed run holds the channel's lease no more, so a WAITING run is a dead one.
    const unsent = { OR: [{ status: 'DEFERRED' }, { status: 'WAITING' }] };
    const held = await this.reportStages({ workspaceId, telegramChannelId }, unsent);
    const last = held.at(-1);
    if (!last) return;
    await this.prisma.telegramAiPostingAutopilotStage.updateMany({
      where: { id: { in: [last.id] }, ...unsent },
      data: {
        status: 'PENDING',
        startedAt: new Date(),
        metadata: { batchId: randomUUID(), release: true },
      },
    });
  }

  private reportStages(
    run: { workspaceId: string; telegramChannelId: string },
    where: Prisma.TelegramAiPostingAutopilotStageWhereInput,
  ) {
    return this.prisma.telegramAiPostingAutopilotStage.findMany({
      // Only these two fields: a row's run also carries its summary.
      where: {
        ...where,
        stage: REPORT_STAGE,
        run: { workspaceId: run.workspaceId, telegramChannelId: run.telegramChannelId },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { id: true, runId: true, createdAt: true, run: { select: { summary: true } } },
    });
  }

  /** Stores unfinished top-ups for the final report; returns the rows due now. */
  private async holdTopUps<
    Row extends {
      id: string;
      createdAt: Date;
      metadata: unknown;
      run: { workspaceId: string; telegramChannelId: string; summary: unknown };
    },
  >(rows: Row[]) {
    const due: Row[] = [];
    for (const row of rows) {
      const [oldest] = await this.reportStages(row.run, { status: 'DEFERRED' });
      if (
        (row.metadata as ReportMeta | null)?.release ||
        !holdsTopUpReport(row.run.summary as RunNotificationSummary, (oldest ?? row).createdAt)
      ) {
        due.push(row);
        continue;
      }
      await this.prisma.telegramAiPostingAutopilotStage.updateMany({
        where: { id: { in: [row.id] }, status: 'PENDING' },
        data: { status: 'DEFERRED' },
      });
    }
    return due;
  }

  /** Another channel of the workspace is running now or is still filling its stock. */
  private async othersBusy(workspaceId: string, own: string[]) {
    const open = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: {
        stage: REPORT_STAGE,
        status: { in: ['DEFERRED', 'PENDING'] },
        createdAt: { gte: new Date(Date.now() - TOP_UP_REPORT_MAX_WAIT_MS) },
        run: { workspaceId, telegramChannelId: { notIn: own } },
      },
      take: 500,
      select: reportRowSelect,
    });
    // A pending unfinished top-up is about to be deferred by its own turn.
    const unfinished = open.filter(({ status, metadata, createdAt, run }) =>
      status === 'DEFERRED' ||
      (!(metadata as ReportMeta | null)?.sendId && run.summary &&
        holdsTopUpReport(run.summary as RunNotificationSummary, createdAt)));
    const busy = await this.prisma.telegramAiPostingSettings.findFirst({
      where: {
        workspaceId,
        telegramChannelId: { notIn: own },
        OR: [
          { autopilotLeaseExpiresAt: { gt: new Date() } },
          {
            autopilotEnabled: true,
            telegramChannelId: { in: unfinished.map(({ run }) => run.telegramChannelId) },
          },
        ],
      },
      select: { id: true },
    });
    return Boolean(busy);
  }

  /**
   * One report for the whole workspace: finished channels wait for the others, a day at most.
   * Returns the rows to send now, or null when they were parked.
   */
  private async joinWorkspace<Row extends ReportRow>(ready: Row[]): Promise<ReportRow[] | null> {
    const results = ready.map(({ run }) => run.summary as RunNotificationSummary);
    if (
      ready.some((row) => (row.metadata as ReportMeta | null)?.release) ||
      results.some(needsOwnerNow)
    )
      return ready;
    const { workspaceId } = ready[0].run;
    const own = ready.map(({ run }) => run.telegramChannelId);
    // An unfinished top-up reaches this point only after its day of waiting is over.
    const expired = results.some(({ topUpPending }) => topUpPending) ||
      ready.some(({ createdAt }) => Date.now() - +createdAt >= TOP_UP_REPORT_MAX_WAIT_MS);
    if (!expired && (await this.othersBusy(workspaceId, own))) {
      await this.prisma.telegramAiPostingAutopilotStage.updateMany({
        // A claim moves startedAt ahead, so a row another sender took meanwhile is left alone.
        where: { id: { in: ready.map(({ id }) => id) }, status: 'PENDING', startedAt: { lte: new Date(Date.now()) } },
        data: {
          startedAt: new Date(Math.min(
            Date.now() + REPORT_WAIT_MS,
            Math.min(...ready.map(({ createdAt }) => +createdAt)) + TOP_UP_REPORT_MAX_WAIT_MS,
          )),
          metadata: { parked: true },
        },
      });
      return null;
    }
    // Read after the lease check: a channel stores its result together with giving up the lease.
    const pending = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: { stage: REPORT_STAGE, status: 'PENDING', run: { workspaceId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: reportRowSelect,
    });
    const known = new Set(ready.map(({ id }) => id));
    const joined: ReportRow[] = [];
    for (const row of pending) {
      const meta = row.metadata as ReportMeta | null;
      if (known.has(row.id) || meta?.sendId || meta?.release) continue;
      if (!meta?.parked && +row.startedAt > Date.now()) continue;
      const summary = await readRunSummary(this.prisma, { ...row.run, runId: row.runId });
      // Unfinished top-ups and reports for the owner keep their own rules.
      if (summary.topUpPending || needsOwnerNow(summary)) continue;
      joined.push({ ...row, run: { ...row.run, summary } });
    }
    return [...joined, ...ready].sort((a, b) => +a.createdAt - +b.createdAt);
  }

  private async deliver(
    group: ReportRow[],
  ) {
    const now = Date.now();
    let ready = group.filter((row) => row.status === 'PENDING');
    const waiting = ready.length < group.length;
    // Nothing finished yet, or the report is claimed or backing off.
    if (!ready.length || ready.some((row) => +row.startedAt > now)) return;
    const meta = ready[0].metadata as ReportMeta | null;
    // A frozen group (sendId) is being resent and is never held again.
    if (!meta?.sendId) {
      ready = await this.holdTopUps(ready);
      if (!ready.length) return;
    }
    const reportable = ready.some(({ run }) => {
      const result = run.summary as RunNotificationSummary;
      return result.generated || result.errors.length || result.skippedBrokenLinks || result.rejectedRepeats;
    });
    if (waiting && !meta?.sendId) {
      const age = now - +ready[0].createdAt;
      if (age < (reportable ? REPORT_WAIT_MS : AUTOPILOT_LEASE_MS)) return;
    }
    if (!meta?.sendId && reportable) {
      const joined = await this.joinWorkspace(ready);
      if (!joined) return;
      ready = joined;
    }

    // The claim also freezes the group, so a resend repeats the same report.
    const sendId = meta?.sendId ?? randomUUID();
    const ids = ready.map(({ id }) => id);
    // Earlier runs join the group once, in the claim's transaction: no other
    // report can take them, and a resend adds up exactly the same runs.
    const claimed = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.telegramAiPostingAutopilotStage.updateMany({
        where: {
          id: { in: ids },
          status: 'PENDING',
          // A parked row is only waiting for company, so it may be taken early.
          OR: [
            { startedAt: { lte: new Date(now) } },
            { metadata: { path: ['parked'], equals: true } },
          ],
        },
        data: {
          startedAt: new Date(now + CLAIM_MS),
          metadata: { batchId: meta?.batchId, sendId },
        },
      });
      // Another sender owns part of the group: undo the claim, the next flush sees the new state.
      if (claim.count !== ids.length) throw new ReportClaimLost();
      if (!meta?.sendId)
        for (const { run, createdAt } of ready)
          await tx.telegramAiPostingAutopilotStage.updateMany({
            where: {
              stage: REPORT_STAGE,
              // An older run still WAITING died without a shutdown: one channel runs once at a time.
              OR: [{ status: 'DEFERRED' }, { status: 'WAITING', createdAt: { lt: createdAt } }],
              run: { workspaceId: run.workspaceId, telegramChannelId: run.telegramChannelId },
            },
            data: { status: 'ATTACHED', metadata: { sendId } },
          });
      return true;
    }).catch((error: unknown) => {
      if (error instanceof ReportClaimLost) return false;
      throw error;
    });
    if (!claimed) return;
    const byChannel = new Map<string, { runId: string; summaries: RunNotificationSummary[] }>();
    let killedRunWork = false;
    for (const row of ready) {
      const channel = {
        workspaceId: row.run.workspaceId,
        telegramChannelId: row.run.telegramChannelId,
      };
      // A parked channel may have run again since: its runs are one line of the report.
      const seen = byChannel.get(channel.telegramChannelId);
      const summaries = seen?.summaries ?? [];
      if (!seen) {
        const earlier = await this.reportStages(channel, {
          status: 'ATTACHED',
          metadata: { path: ['sendId'], equals: sendId },
        });
        for (const { runId, run } of earlier)
          summaries.push(await readRunSummary(this.prisma, { ...channel, runId, summary: run.summary }));
      }
      summaries.push(row.run.summary as RunNotificationSummary);
      killedRunWork ||= summaries.some(hasKilledRunWork);
      byChannel.set(channel.telegramChannelId, { runId: row.runId, summaries });
    }
    const items = [...byChannel].map(([channelId, { runId, summaries }]) => ({
      channelId,
      runId,
      result: mergeRunSummaries(summaries),
    }));
    // Held runs count too: the run that ends a top-up may have saved nothing itself.
    const sent =
      !(killedRunWork || items.some(({ result }) => result.generated || result.errors.length || result.skippedBrokenLinks || result.rejectedRepeats)) ||
      (await this.notifications.emitCombinedRunSummary(
        ready[0].run.workspaceId,
        items,
      )) !== false;
    if (sent)
      await this.prisma.telegramAiPostingAutopilotStage.updateMany({
        where: {
          stage: REPORT_STAGE,
          status: 'ATTACHED',
          metadata: { path: ['sendId'], equals: sendId },
        },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
    const attempt = ready[0].attempt;
    await this.prisma.telegramAiPostingAutopilotStage.updateMany({
      where: { id: { in: ids } },
      data: sent
        ? { status: 'COMPLETED', completedAt: new Date() }
        : {
            attempt: attempt + 1,
            startedAt: new Date(
              Date.now() +
                Math.min(MAX_RETRY_DELAY_MS, 60_000 * 2 ** (attempt - 1)),
            ),
          },
    });
  }
}
