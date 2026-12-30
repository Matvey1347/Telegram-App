import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { REPORT_STAGE } from './telegram-ai-posting-autopilot-report-outbox';
import { SHARED_BATCH_STAGE } from './telegram-ai-posting-autopilot-shared-batch';

const reportStage = { in: [REPORT_STAGE, SHARED_BATCH_STAGE] };

type Channel = { workspaceId: string; telegramChannelId: string };

/** Post IDs a finished run stored; null when it kept none, like an old or a killed run. */
function storedPostIds(summary: Prisma.JsonValue): string[] | null {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return null;
  const ids = summary.reportPostIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : null;
}

/**
 * The runs added up in the report that links to `runId`. One report may cover several runs
 * of a channel (a held top-up, a killed run), and its link names only the last of them.
 */
async function reportRuns(prisma: PrismaService, channel: Channel, runId: string) {
  const report = await prisma.telegramAiPostingAutopilotStage.findFirst({
    where: { runId, stage: reportStage, run: channel },
    select: { metadata: true },
  });
  const sendId = (report?.metadata as { sendId?: string } | null | undefined)?.sendId;
  return prisma.telegramAiPostingAutopilotRun.findMany({
    where: {
      ...channel,
      ...(sendId
        ? { stages: { some: { stage: reportStage, metadata: { path: ['sendId'], equals: sendId } } } }
        : { id: runId }),
    },
    select: { id: true, summary: true },
  });
}

/** Posts created (or, by a shared batch, scheduled) by the runs of one Autopilot report, whatever their status is now. */
export async function readAutopilotReportPostIds(
  prisma: PrismaService,
  channel: Channel,
  runId: string,
): Promise<string[]> {
  const runs = (await reportRuns(prisma, channel, runId)).map(({ id, summary }) => ({
    id,
    postIds: storedPostIds(summary),
  }));
  const stored = runs.flatMap(({ postIds }) => postIds ?? []);
  const unrecorded = runs.filter(({ postIds }) => !postIds).map(({ id }) => id);
  if (!unrecorded.length) return [...new Set(stored)];

  // Runs without recorded IDs are resolved using the stored generation ledger.
  const operations = await prisma.aiOperation.findMany({
    where: {
      workspaceId: channel.workspaceId,
      aiPostingChannelId: channel.telegramChannelId,
      aiPostingAutopilotRunId: { in: unrecorded },
      aiPostingManagedPostId: { not: null },
    },
    select: { aiPostingManagedPostId: true },
    distinct: ['aiPostingManagedPostId'],
  });
  return [
    ...new Set([
      ...stored,
      ...operations.flatMap(({ aiPostingManagedPostId: id }) => (id ? [id] : [])),
    ]),
  ];
}
