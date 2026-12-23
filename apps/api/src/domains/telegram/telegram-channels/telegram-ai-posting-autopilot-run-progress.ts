import type { PrismaService } from '../../../prisma/prisma.service';
import { readAutopilotRunCosts } from './telegram-ai-posting-autopilot-costs';
import type { RunNotificationSummary } from './telegram-ai-posting-autopilot-notification.service';

const DRAFT_SAVED = 'DRAFT_SAVED';
const POST_SCHEDULED = 'POST_SCHEDULED';

/**
 * Stored as each result happens: a killed run never returns its summary.
 * A failed write only costs the report a line, so it never stops the run.
 */
export async function recordRunProgress(
  prisma: PrismaService,
  runId: string,
  postId: string,
  scheduled?: { scheduleMode: string },
) {
  try {
    await prisma.telegramAiPostingAutopilotStage.create({
      data: {
        runId,
        postId,
        stage: scheduled ? POST_SCHEDULED : DRAFT_SAVED,
        status: 'COMPLETED',
        completedAt: new Date(),
        ...(scheduled ? { metadata: { scheduleMode: scheduled.scheduleMode } } : {}),
      },
    });
  } catch {
    // The post itself is saved or scheduled already.
  }
}

/** The stored summary, or for a killed run the one rebuilt from its progress and AI receipts. */
export async function readRunSummary(
  prisma: PrismaService,
  run: { runId: string; workspaceId: string; telegramChannelId: string; summary: unknown },
): Promise<RunNotificationSummary> {
  if (run.summary) return run.summary as RunNotificationSummary;
  const [progress, costs] = await Promise.all([
    prisma.telegramAiPostingAutopilotStage.findMany({
      where: { runId: run.runId, OR: [{ stage: DRAFT_SAVED }, { stage: POST_SCHEDULED }] },
      select: { stage: true, metadata: true },
    }),
    readAutopilotRunCosts(prisma, run.workspaceId, run.telegramChannelId, run.runId),
  ]);
  const scheduled = progress.filter(({ stage }) => stage === POST_SCHEDULED);
  const modes = new Set(
    scheduled.map(({ metadata }) => (metadata as { scheduleMode: string }).scheduleMode),
  );
  return {
    // Stock and coverage were never measured: null keeps them out of the report.
    coverageDays: null,
    targetCoverageDays: 0,
    criticalDraftThreshold: 0,
    readyDrafts: 0,
    scheduledInWindow: 0,
    generated: progress.length - scheduled.length,
    scheduled: scheduled.length,
    scheduleMode: modes.size > 1 ? 'MIXED' : ([...modes][0] ?? 'NO_SCHEDULE'),
    errors: [],
    ...costs,
  };
}
