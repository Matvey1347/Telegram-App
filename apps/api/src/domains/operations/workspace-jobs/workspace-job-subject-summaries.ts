import type {
  WorkspaceJobSubjectType,
  WorkspaceJobSummary,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { toWorkspaceJobSummary } from './workspace-job.mapper';

/**
 * The job running for each of the given subjects, read in one query for a
 * whole page of cards. A subject has at most one unfinished job, so the answer
 * never holds more rows than subjects were asked for.
 */
export async function loadActiveJobSummaries(
  prisma: Pick<PrismaService, 'workspaceJob'>,
  workspaceId: string,
  subjectType: WorkspaceJobSubjectType,
  subjectIds: string[],
): Promise<Map<string, WorkspaceJobSummary>> {
  if (!subjectIds.length) return new Map();
  const rows = await prisma.workspaceJob.findMany({
    where: {
      workspaceId,
      subjectType,
      subjectId: { in: subjectIds },
      status: { in: ['QUEUED', 'RUNNING'] },
    },
    select: {
      id: true,
      kind: true,
      status: true,
      phase: true,
      progressCompleted: true,
      progressTotal: true,
      failedCount: true,
      subjectId: true,
    },
  });
  return new Map(
    rows.flatMap((row) =>
      row.subjectId ? [[row.subjectId, toWorkspaceJobSummary(row)]] : [],
    ),
  );
}
