import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import type {
  WorkspaceJobRegistry,
  WorkspaceJobResultTarget,
} from './workspace-job-registry.service';

const logger = new Logger('WorkspaceJobResult');

/**
 * What the final write of a job says about its steps. A kind without results
 * writes nothing. A result that cannot be read never keeps the job from
 * ending; it is cleared, so that an earlier attempt does not speak for it.
 */
export async function finalResult(
  registry: WorkspaceJobRegistry,
  job: WorkspaceJobResultTarget & { id: string; kind: string },
  failures: WorkspaceJobStepFailure[] | null,
): Promise<Pick<Prisma.WorkspaceJobUpdateManyMutationInput, 'result'>> {
  const definition = registry.get(job.kind);
  if (!definition?.result) return {};
  try {
    return { result: await definition.result(job, failures) };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    logger.warn(
      `WORKSPACE_JOB_RESULT_READ_FAILED ${job.kind} ${job.id} ` +
        (typeof code === 'string' ? code : 'UNKNOWN'),
    );
    return { result: Prisma.DbNull };
  }
}
