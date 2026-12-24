import type { PrismaService } from '../../../prisma/prisma.service';
import { readAutopilotRunCosts } from './telegram-ai-posting-autopilot-costs';
import type { RunNotificationSummary } from './telegram-ai-posting-autopilot-notification.service';

const SCHEDULE_ATTEMPT = 'SCHEDULE_ATTEMPT';

/**
 * Noted before the post is scheduled: a killed run never returns its summary, and
 * a note written afterwards could be lost. A failed write never stops scheduling.
 */
export async function noteScheduleAttempt(prisma: PrismaService, runId: string, postId: string) {
  try {
    await prisma.telegramAiPostingAutopilotStage.create({
      data: { runId, postId, stage: SCHEDULE_ATTEMPT, status: 'COMPLETED', completedAt: new Date() },
    });
  } catch {
    // Only the report of a killed run would miss this post.
  }
}

type StoredRun = { runId: string; workspaceId: string; telegramChannelId: string; summary: unknown };

/** The posts this run scheduled. A later attempt on a post means this one did not succeed. */
async function readScheduled(prisma: PrismaService, run: StoredRun) {
  const attempts = await prisma.telegramAiPostingAutopilotStage.findMany({
    where: { runId: run.runId, stage: SCHEDULE_ATTEMPT },
    select: { postId: true, createdAt: true },
  });
  if (!attempts.length) return [];
  const others = await prisma.telegramAiPostingAutopilotStage.findMany({
    where: {
      stage: SCHEDULE_ATTEMPT,
      runId: { not: run.runId },
      postId: { in: attempts.map(({ postId }) => postId!) },
    },
    select: { postId: true, createdAt: true },
  });
  const own = attempts.filter(
    (attempt) =>
      !others.some((other) => other.postId === attempt.postId && other.createdAt > attempt.createdAt),
  );
  return prisma.telegramManagedPost.findMany({
    where: {
      workspaceId: run.workspaceId,
      id: { in: own.map(({ postId }) => postId!) },
      status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
    },
    select: { scheduleMode: true },
  });
}

/** The stored summary, or for a killed run the one rebuilt from what it left in the database. */
export async function readRunSummary(
  prisma: PrismaService,
  run: StoredRun,
): Promise<RunNotificationSummary> {
  if (run.summary) return run.summary as RunNotificationSummary;
  const [drafts, scheduled, costs] = await Promise.all([
    // Linked to the post in the transaction that saves the draft.
    prisma.aiOperation.findMany({
      where: {
        workspaceId: run.workspaceId,
        aiPostingChannelId: run.telegramChannelId,
        aiPostingAutopilotRunId: run.runId,
        aiPostingManagedPostId: { not: null },
      },
      distinct: ['aiPostingManagedPostId'],
      select: { aiPostingManagedPostId: true },
    }),
    readScheduled(prisma, run),
    readAutopilotRunCosts(prisma, run.workspaceId, run.telegramChannelId, run.runId),
  ]);
  const modes = new Set(scheduled.map(({ scheduleMode }) => scheduleMode ?? 'NO_SCHEDULE'));
  return {
    // Stock and coverage were never measured: null keeps them out of the report.
    coverageDays: null,
    targetCoverageDays: 0,
    criticalDraftThreshold: 0,
    readyDrafts: 0,
    scheduledInWindow: 0,
    generated: drafts.length,
    scheduled: scheduled.length,
    scheduleMode: modes.size > 1 ? 'MIXED' : ([...modes][0] ?? 'NO_SCHEDULE'),
    errors: [],
    ...costs,
  };
}

/** A killed run has no error to report, yet its schedule or costs alone must reach the owner. */
export function hasKilledRunWork(result: RunNotificationSummary) {
  const spent = result.unknownCosts || result.subscription || Object.keys(result.costs ?? {}).length;
  return result.coverageDays === null && Boolean(result.scheduled || spent);
}
