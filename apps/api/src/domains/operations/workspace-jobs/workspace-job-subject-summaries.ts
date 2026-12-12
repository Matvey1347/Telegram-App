import { Logger } from '@nestjs/common';
import type {
  WorkspaceJobSubjectType,
  WorkspaceJobSummary,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { toWorkspaceJobSummary } from './workspace-job.mapper';

const logger = new Logger('WorkspaceJobSubjectSummaries');

/**
 * The job running for each of the given subjects, read in one query for a
 * whole page of cards. A subject has at most one unfinished job, so the answer
 * never holds more rows than subjects were asked for.
 *
 * The answer only decorates the subject. When it cannot be read the subject is
 * shown without a job: a plan must still open, and a change that is already
 * saved must still be answered.
 */
export async function loadActiveJobSummaries(
  prisma: Pick<PrismaService, 'workspaceJob'>,
  workspaceId: string,
  subjectType: WorkspaceJobSubjectType,
  subjectIds: string[],
): Promise<Map<string, WorkspaceJobSummary>> {
  if (!subjectIds.length) return new Map();
  try {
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
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    logger.warn(
      `WORKSPACE_JOB_SUMMARY_READ_FAILED ${subjectType} ` +
        (typeof code === 'string' ? code : 'UNKNOWN'),
    );
    return new Map();
  }
}
