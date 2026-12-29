import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  TelegramChannelSyncOutcome,
  TelegramWorkspaceSyncSelection,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { sanitizeStoredFailureReason } from '../../../common/security/operational-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import {
  WorkspaceJobRegistry,
  WorkspaceJobStop,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { SYNC_STEP_SECTIONS } from './channel-source-state';
import type { SyncNowDto } from './dto';
import { authorizeChannelPostsJob } from './telegram-channel-posts-job-access';
import { TelegramChannelSyncOrchestrator } from './telegram-channel-sync.orchestrator';

export const SYNC_CHANNEL_KIND = 'channels.sync';
export const SYNC_CHANNEL_PERMISSION = 'channels.editAny';
const FAILED = 'TELEGRAM_CHANNEL_SYNC_FAILED';

type Section = keyof TelegramWorkspaceSyncSelection;
export type SyncChannelPayload = {
  options: Pick<SyncNowDto, 'telegramUserAccountId' | 'postLimit'>;
  /** The sections that were asked for, and those not yet read. */
  sections: Section[];
  left: Section[];
  outcome?: TelegramChannelSyncOutcome;
};
type SyncResult = Awaited<
  ReturnType<TelegramChannelSyncOrchestrator['syncNow']>
>;

const text = (value: unknown) => (typeof value === 'string' ? value : null);

/** What a person is told about a sync. The rest is read from its records. */
function outcomeOf(result: SyncResult): TelegramChannelSyncOutcome {
  const { publicInfo, historical, channelStatsSync: stats } = result;
  const snapshot = stats?.snapshot?.normalizedStats;
  return {
    status: result.status,
    steps: result.steps.map(({ step, status }) => ({ step, status })),
    publicInfo: {
      updated: Boolean(publicInfo?.updated),
      subscribersCount: publicInfo?.subscribersCount ?? null,
      reason: text(publicInfo?.reason),
    },
    historical: {
      imported: historical?.imported ?? 0,
      updated: historical?.updated ?? 0,
      postsUpdated: historical?.postsUpdated ?? 0,
      inviteLinksScope: text(historical?.inviteLinksScope),
      inviteLinksFetchedTotal: historical?.inviteLinksFetchedTotal ?? 0,
      inviteLinksExpectedTotal: historical?.inviteLinksExpectedTotal ?? 0,
      inviteLinksMissingTotal: historical?.inviteLinksMissingTotal ?? 0,
    },
    postsMetricsSync: {
      syncedPosts: result.postsMetricsSync?.syncedPosts ?? 0,
    },
    olderPostsBackfill: {
      syncedPosts: result.olderPostsBackfill?.syncedPosts ?? 0,
    },
    channelStatsSync: {
      success: Boolean(stats?.success),
      pointsUpserted: stats?.pointsUpserted ?? 0,
      snapshot: snapshot
        ? {
            normalizedStats: {
              status: text(snapshot.status),
              period: snapshot.period ?? null,
            },
          }
        : null,
    },
    managedPosts: result.managedPostsSync?.posts?.length ?? 0,
  };
}

/**
 * Reads one channel section by section. Reading again is safe, so a run after
 * a restart takes the same sections once more; a retry takes those that failed.
 */
@Injectable()
export class TelegramChannelSyncJob implements OnModuleInit {
  constructor(
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    const authorize = (userId: string, job: { workspaceId: string }) =>
      authorizeChannelPostsJob(
        this.moduleRef,
        userId,
        job as never,
        SYNC_CHANNEL_PERMISSION,
      );
    this.registry.register({
      kind: SYNC_CHANNEL_KIND,
      // Reads for minutes: posts and ads must not wait for it.
      background: true,
      authorize: async (userId, job, action) =>
        action === 'view' || (await authorize(userId, job)),
      run: async (context) =>
        this.run(context, {
          allowed: () => authorize(context.job.actorUserId, context.job),
          // Request-scoped: injecting it would keep this job unregistered.
          sync: await resolveForWorkspace(
            this.moduleRef,
            TelegramChannelSyncOrchestrator,
            context.job.workspaceId,
          ),
        }),
      result: (job) =>
        Promise.resolve(
          (job.payload as SyncChannelPayload | null)?.outcome ?? {},
        ),
    });
  }

  async run(
    { job, checkpoint, progress, keep }: WorkspaceJobKeepingContext,
    ports: {
      allowed: () => Promise<boolean>;
      sync: Pick<TelegramChannelSyncOrchestrator, 'syncNow'>;
    },
  ): Promise<WorkspaceJobRunResult> {
    const payload = job.payload as SyncChannelPayload;
    const { sections, left, options } = payload;
    if (!(await ports.allowed())) {
      return { status: 'FAILED', errorCode: 'FORBIDDEN' };
    }
    const report = (completed: number) =>
      progress({ phase: 'SYNCING', completed });
    // The process ended between the last mark and the final status.
    if (!left.length) {
      await report(sections.length);
      return { status: 'SUCCEEDED' };
    }
    const done = sections.length - left.length;
    const selection = Object.fromEntries(
      Object.values(SYNC_STEP_SECTIONS).map((section) => [
        section,
        left.includes(section),
      ]),
    );
    let reading = 0;
    let result: SyncResult;
    try {
      result = await ports.sync.syncNow(
        job.actorUserId,
        job.subjectId ?? '',
        { ...options, ...selection },
        // Called many times within a section: only the next one is a step.
        async (_item, section) => {
          if (section <= reading || section > left.length) return;
          reading = section;
          await report(done + section - 1);
          await checkpoint();
        },
      );
    } catch (error) {
      if (error instanceof WorkspaceJobStop) throw error;
      await report(done);
      const { code } = structuredErrorPayload(error, FAILED, 'Sync failed');
      return { status: 'FAILED', errorCode: code };
    }
    const failed = result.steps.filter(
      ({ step, status }) => status === 'failed' && SYNC_STEP_SECTIONS[step],
    );
    const failures = failed.map<WorkspaceJobStepFailure>((step) => ({
      stepKey: step.step,
      channel: null,
      error: {
        code: FAILED,
        message: sanitizeStoredFailureReason(step.message, 'Sync failed'),
      },
      retryable: true,
    }));
    const next: SyncChannelPayload = {
      ...payload,
      left: failed.map(({ step }) => SYNC_STEP_SECTIONS[step]),
      outcome: outcomeOf(result),
    };
    keep(next);
    await progress({
      phase: 'SYNCING',
      completed: sections.length - failures.length,
      failed: failures.length,
    });
    // Limited visibility of a section is an answer, not an error.
    if (!failures.length) return { status: 'SUCCEEDED' };
    return failures.length < sections.length
      ? { status: 'PARTIAL', failures }
      : { status: 'FAILED', failures, errorCode: FAILED };
  }
}
