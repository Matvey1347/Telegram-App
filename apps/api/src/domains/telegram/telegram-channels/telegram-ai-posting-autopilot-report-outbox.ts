import type { PrismaService } from '../../../prisma/prisma.service';
import type {
  RunNotificationSummary,
  TelegramAiPostingAutopilotNotificationService,
} from './telegram-ai-posting-autopilot-notification.service';

/** How long finished channels wait for a slow one before their report goes out. */
export const REPORT_WAIT_MS = 15 * 60_000;
const REPORT_STAGE = 'REPORT';
const MAX_ATTEMPTS = 3;

/** Written together with the run's completion, so a finished result cannot be lost. */
export function pendingReportStage(batchId: string) {
  return {
    stages: {
      create: { stage: REPORT_STAGE, status: 'PENDING', metadata: { batchId } },
    },
  };
}

function pendingWhere(workspaceId?: string) {
  return {
    stage: REPORT_STAGE,
    status: 'PENDING',
    run: {
      workspaceId,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
    },
  };
}

/** Delivers one report per workspace and batch from the stored channel results. */
export class AutopilotReportOutbox {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: TelegramAiPostingAutopilotNotificationService,
  ) {}

  async hasPending() {
    const row = await this.prisma.telegramAiPostingAutopilotStage.findFirst({
      where: pendingWhere(),
      select: { id: true },
    });
    return Boolean(row);
  }

  /**
   * `final` closes groups with nothing to report; otherwise their channels wait for
   * the rest of the batch. Calls are serialized so a report is not sent twice.
   */
  flush(options: { workspaceId?: string; final: boolean }) {
    const next = this.queue.then(() => this.send(options));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async send({
    workspaceId,
    final,
  }: {
    workspaceId?: string;
    final: boolean;
  }) {
    const rows = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: pendingWhere(workspaceId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: {
        id: true,
        runId: true,
        attempt: true,
        metadata: true,
        run: {
          select: { workspaceId: true, telegramChannelId: true, summary: true },
        },
      },
    });
    const groups = new Map<string, typeof rows>();
    for (const row of rows) {
      const batch = (row.metadata as { batchId?: string } | null)?.batchId;
      const key = `${row.run.workspaceId}:${batch}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const group of groups.values()) {
      const items = group.map(({ runId, run }) => ({
        channelId: run.telegramChannelId,
        runId,
        result: run.summary as unknown as RunNotificationSummary,
      }));
      const reportable = items.some(
        ({ result }) => result.generated || result.errors.length,
      );
      if (!reportable && !final) continue;
      const sent =
        !reportable ||
        (await this.notifications.emitCombinedRunSummary(
          group[0].run.workspaceId,
          items,
        )) !== false;
      const attempt = group[0].attempt + 1;
      await this.prisma.telegramAiPostingAutopilotStage.updateMany({
        where: { id: { in: group.map(({ id }) => id) } },
        data: sent
          ? { status: 'COMPLETED', completedAt: new Date() }
          : { attempt, status: attempt > MAX_ATTEMPTS ? 'FAILED' : 'PENDING' },
      });
    }
  }
}
