import { Injectable } from '@nestjs/common';
import type {
  TelegramWorkspaceSyncSelection,
  WorkspaceJobAdmission,
} from '@telegram-system/shared';
import { badRequest } from '../../../common/http/structured-http-error';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';
import {
  SYNC_ALL_CHANNELS_KIND,
  type SyncAllChannelsPayload,
} from './telegram-workspace-sync-job';

/** Accepts the synchronization of every channel as a job. */
@Injectable()
export class TelegramWorkspaceSyncAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly sync: TelegramWorkspaceFullSyncService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    requested: TelegramWorkspaceSyncSelection,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    // A validated body is a class instance; a job compares and keeps plain data.
    const selection = { ...requested };
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: SYNC_ALL_CHANNELS_KIND,
      idempotencyKey,
      fingerprint: { selection },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    if (!Object.values(selection).some(Boolean)) {
      throw badRequest(
        'TELEGRAM_CHANNEL_SYNC_NOTHING_SELECTED',
        'Select at least one sync section',
      );
    }
    const channels = await this.sync.manualSyncChannels(workspaceId);
    if (!channels.length) {
      throw badRequest(
        'TELEGRAM_CHANNEL_SYNC_NO_CHANNELS',
        'There are no channels to synchronize',
      );
    }
    const payload: SyncAllChannelsPayload = { selection, channels };
    return this.jobs.admit({
      ...request,
      subject: { type: 'WORKSPACE_CHANNELS', id: workspaceId, title: '' },
      payload,
      total: channels.length,
      phase: 'SYNCING',
    });
  }
}
