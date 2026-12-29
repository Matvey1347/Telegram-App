import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  TelegramWorkspaceSyncSelection,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { sanitizeStoredFailureReason } from '../../../common/security/operational-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';

export const SYNC_ALL_CHANNELS_KIND = 'channels.sync_all';
export const SYNC_ALL_CHANNELS_PERMISSION = 'channels.editAny';

export type SyncAllChannelsPayload = {
  selection: TelegramWorkspaceSyncSelection;
  channels: { id: string; title: string; done?: true }[];
};

/**
 * Synchronizes the channels of the workspace one after another. Reading a
 * channel again is safe, so the only record is the payload: it marks the
 * channels that are done, and a run after a restart or a retry takes the rest.
 */
@Injectable()
export class TelegramWorkspaceSyncJob implements OnModuleInit {
  constructor(
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
    private readonly sync: TelegramWorkspaceFullSyncService,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: SYNC_ALL_CHANNELS_KIND,
      background: true,
      authorize: async (userId, { workspaceId }, action) =>
        action === 'view' || (await this.allowed(userId, workspaceId)),
      run: (context) => this.run(context),
    });
  }

  private async allowed(userId: string, workspaceId: string) {
    // Request-scoped: injecting it would keep this job unregistered.
    const access = await resolveForWorkspace(
      this.moduleRef,
      WorkspaceAuthorizationService,
      workspaceId,
    );
    return access.can(userId, SYNC_ALL_CHANNELS_PERMISSION);
  }

  async run({
    job,
    checkpoint,
    progress,
    keep,
  }: WorkspaceJobKeepingContext): Promise<WorkspaceJobRunResult> {
    const { workspaceId, actorUserId: userId } = job;
    const { selection, ...rest } = job.payload as SyncAllChannelsPayload;
    const channels = rest.channels.map((channel) => ({ ...channel }));
    const failures: WorkspaceJobStepFailure[] = [];
    const report = () =>
      progress({
        phase: 'SYNCING',
        completed: channels.filter(({ done }) => done).length,
        failed: failures.length,
      });
    if (!(await this.allowed(userId, workspaceId))) {
      return { status: 'FAILED', errorCode: 'FORBIDDEN' };
    }
    await report();
    for (const channel of channels) {
      if (channel.done) continue;
      await checkpoint();
      const reason = await this.sync
        .syncWorkspace({
          workspaceId,
          actor: { type: 'MANUAL', userId },
          selection,
          channelIds: [channel.id],
        })
        // A channel archived meanwhile is simply not there any more.
        .then((result) => result.failures[0]?.reason)
        .catch((error: unknown) =>
          sanitizeStoredFailureReason(error, 'Channel sync failed'),
        );
      if (reason) {
        failures.push({
          stepKey: channel.id,
          title: channel.title,
          channel: null,
          error: { code: 'TELEGRAM_CHANNEL_SYNC_FAILED', message: reason },
          retryable: true,
        });
      } else {
        channel.done = true;
        keep({ selection, channels });
      }
      await report();
    }
    if (!failures.length) return { status: 'SUCCEEDED' };
    return failures.length < channels.length
      ? { status: 'PARTIAL', failures }
      : {
          status: 'FAILED',
          failures,
          errorCode: 'TELEGRAM_CHANNEL_SYNC_FAILED',
        };
  }
}
