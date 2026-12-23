import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AUTOPILOT_LEASE_MS } from './telegram-ai-posting-autopilot-policy';
import type {
  RunNotificationSummary,
  TelegramAiPostingAutopilotNotificationService,
} from './telegram-ai-posting-autopilot-notification.service';
import {
  holdsTopUpReport,
  mergeRunSummaries,
} from './telegram-ai-posting-autopilot-report-rollup';

/** How long finished channels wait for a slow one before their report goes out. */
export const REPORT_WAIT_MS = 15 * 60_000;
/** How long one sender owns a report before another may retry it. */
const CLAIM_MS = 5 * 60_000;
const MAX_RETRY_DELAY_MS = 60 * 60_000;
export const REPORT_STAGE = 'REPORT';

type ReportMeta = { batchId?: string; sendId?: string };

/** Created with the run, so the batch knows which channels are still working. */
export function waitingReportStage(batchId: string) {
  return {
    stages: {
      create: { stage: REPORT_STAGE, status: 'WAITING', metadata: { batchId } },
    },
  };
}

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
      where: { stage: REPORT_STAGE, status: 'PENDING' },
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
      select: {
        id: true,
        runId: true,
        status: true,
        attempt: true,
        startedAt: true,
        createdAt: true,
        metadata: true,
        run: {
          select: { workspaceId: true, telegramChannelId: true, summary: true },
        },
      },
    });
    const groups = new Map<string, typeof rows>();
    for (const row of rows) {
      const meta = row.metadata as ReportMeta | null;
      const key = `${row.run.workspaceId}:${meta?.sendId ?? meta?.batchId}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const group of groups.values()) await this.deliver(group);
  }

  /** Results of the earlier runs of a top-up that has not been reported yet. */
  private deferredStages(run: { workspaceId: string; telegramChannelId: string }) {
    return this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: {
        stage: REPORT_STAGE,
        status: 'DEFERRED',
        run: {
          workspaceId: run.workspaceId,
          telegramChannelId: run.telegramChannelId,
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { id: true, createdAt: true, run: { select: { summary: true } } },
    });
  }

  private async deliver(
    group: {
      id: string;
      runId: string;
      status: string;
      attempt: number;
      startedAt: Date;
      createdAt: Date;
      metadata: unknown;
      run: {
        workspaceId: string;
        telegramChannelId: string;
        summary: unknown;
      };
    }[],
  ) {
    const now = Date.now();
    let ready = group.filter((row) => row.status === 'PENDING');
    const waiting = ready.length < group.length;
    // Nothing finished yet, or the report is claimed or backing off.
    if (!ready.length || ready.some((row) => +row.startedAt > now)) return;
    const meta = ready[0].metadata as ReportMeta | null;
    const items: { channelId: string; runId: string; result: RunNotificationSummary }[] = [];
    const earlierIds: string[] = [];
    const reported: typeof ready = [];
    for (const row of ready) {
      const earlier = await this.deferredStages(row.run);
      const result = row.run.summary as RunNotificationSummary;
      // A frozen group (sendId) is being resent and is never held again.
      if (!meta?.sendId && holdsTopUpReport(result, (earlier[0] ?? row).createdAt)) {
        await this.prisma.telegramAiPostingAutopilotStage.updateMany({
          where: { id: { in: [row.id] }, status: 'PENDING' },
          data: { status: 'DEFERRED' },
        });
        continue;
      }
      reported.push(row);
      earlierIds.push(...earlier.map(({ id }) => id));
      items.push({
        channelId: row.run.telegramChannelId,
        runId: row.runId,
        result: mergeRunSummaries([
          ...earlier.map(({ run }) => run.summary as RunNotificationSummary),
          result,
        ]),
      });
    }
    ready = reported;
    if (!ready.length) return;
    const reportable = items.some(
      ({ result }) => result.generated || result.errors.length,
    );
    if (waiting && !meta?.sendId) {
      const age = now - +ready[0].createdAt;
      if (age < (reportable ? REPORT_WAIT_MS : AUTOPILOT_LEASE_MS)) return;
    }

    // The claim also freezes the group, so a resend repeats the same report.
    const sendId = meta?.sendId ?? randomUUID();
    const ids = ready.map(({ id }) => id);
    const claim = await this.prisma.telegramAiPostingAutopilotStage.updateMany({
      where: {
        id: { in: ids },
        status: 'PENDING',
        startedAt: { lte: new Date(now) },
      },
      data: {
        startedAt: new Date(now + CLAIM_MS),
        metadata: { batchId: meta?.batchId, sendId },
      },
    });
    if (claim.count !== ids.length) return;
    const sent =
      !reportable ||
      (await this.notifications.emitCombinedRunSummary(
        ready[0].run.workspaceId,
        items,
      )) !== false;
    const attempt = ready[0].attempt;
    await this.prisma.telegramAiPostingAutopilotStage.updateMany({
      where: { id: { in: sent ? [...ids, ...earlierIds] : ids } },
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
