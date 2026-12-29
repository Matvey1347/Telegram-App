import {
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import { sanitizeStoredFailureReason } from '../../../../common/security/operational-error';
import { resolveForWorkspace } from '../../../../common/workspace-scoped-provider';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from '../../../operations/workspace-jobs/workspace-job-registry.service';
import { CrmAccountNotReadyHere } from '../telegram-crm-runtime-operations';
import { TelegramLeadPolicy } from './lead-policy.service';
import { TelegramLeadTransportService } from './lead-transport.service';

export const LEADS_REFRESH_KIND = 'leads.refresh_sources';
const FAILED = 'LEAD_SOURCE_REFRESH_FAILED';
const PAGE = 50;
/** Older posts are read by the history autopilot. */
const PAGES = 10;

export type LeadsRefreshPayload = {
  sources: { id: string; title: string; done?: true }[];
};

/**
 * Reads the latest posts of lead sources one source after another. Reading a
 * post again changes nothing, so a run after a restart takes the source it
 * stopped at from its start.
 */
@Injectable()
export class TelegramLeadRefreshJob implements OnModuleInit {
  constructor(
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: LEADS_REFRESH_KIND,
      // Reads for minutes: posts and ads must not wait for it.
      background: true,
      authorize: async (userId, { workspaceId }, action) => {
        const policy = await resolveForWorkspace(
          this.moduleRef,
          TelegramLeadPolicy,
          workspaceId,
        );
        return policy.access(userId, action).then(
          () => true,
          (error: unknown) => {
            if (error instanceof ForbiddenException) return false;
            throw error;
          },
        );
      },
      run: async (context) =>
        this.run(
          context,
          // Request-scoped: injecting it would keep this job unregistered.
          await resolveForWorkspace(
            this.moduleRef,
            TelegramLeadTransportService,
            context.job.workspaceId,
          ),
        ),
    });
  }

  /** `scan` checks the author's rights and the source again for each page. */
  async run(
    { job, checkpoint, progress, keep }: WorkspaceJobKeepingContext,
    transport: Pick<TelegramLeadTransportService, 'scan'>,
  ): Promise<WorkspaceJobRunResult> {
    const sources = (job.payload as LeadsRefreshPayload).sources.map(
      (source) => ({ ...source }),
    );
    const failures: WorkspaceJobStepFailure[] = [];
    let notReady: CrmAccountNotReadyHere | null = null;
    const report = () =>
      progress({
        phase: 'SYNCING',
        completed: sources.filter(({ done }) => done).length,
        failed: failures.length,
      });
    await report();
    for (const source of sources) {
      if (source.done) continue;
      const error = await this.read(
        job.actorUserId,
        source.id,
        checkpoint,
        transport,
      );
      if (error?.cause instanceof CrmAccountNotReadyHere) {
        // Not a failure of the source. Sources of other accounts go on.
        notReady = error.cause;
      } else if (error) {
        failures.push({
          stepKey: source.id,
          title: source.title,
          channel: null,
          error: {
            code: FAILED,
            message: sanitizeStoredFailureReason(error.cause, 'Refresh failed'),
          },
          retryable: true,
        });
      } else {
        source.done = true;
        keep({ sources });
      }
      await report();
    }
    // No step is open here, so the runner starts the job again after a pause
    // and it takes the sources that are not done.
    if (notReady) throw notReady;
    if (!failures.length) return { status: 'SUCCEEDED' };
    return failures.length < sources.length
      ? { status: 'PARTIAL', failures }
      : { status: 'FAILED', failures, errorCode: FAILED };
  }

  private async read(
    userId: string,
    sourceId: string,
    checkpoint: () => Promise<void>,
    transport: Pick<TelegramLeadTransportService, 'scan'>,
  ): Promise<{ cause: unknown } | null> {
    let beforeId: number | undefined;
    for (let page = 0; page < PAGES; page++) {
      // Outside the catch: a stop of the job is not a failure of the source.
      await checkpoint();
      try {
        const { hasMore, nextBeforeId } = await transport.scan(
          userId,
          sourceId,
          { limit: PAGE, beforeId },
        );
        if (!hasMore) return null;
        if (!nextBeforeId || nextBeforeId === beforeId)
          throw new Error('Invalid history cursor');
        beforeId = nextBeforeId;
      } catch (cause) {
        return { cause };
      }
    }
    return null;
  }
}
