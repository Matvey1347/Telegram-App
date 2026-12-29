import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  TelegramChannelSyncOutcome,
  TelegramWorkspaceSyncSelection,
  WorkspaceJobAdmission,
} from '@telegram-system/shared';
import { badRequest } from '../../../common/http/structured-http-error';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { SyncNowDto } from './dto';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import {
  SYNC_CHANNEL_KIND,
  type SyncChannelPayload,
} from './telegram-channel-sync-job';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';

/** Accepts the synchronization of one channel as a job. */
@Injectable()
export class TelegramChannelSyncAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly catalog: TelegramChannelCatalogService,
    private readonly support: TelegramChannelsSupportService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    channelId: string,
    dto: SyncNowDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: SYNC_CHANNEL_KIND,
      idempotencyKey,
      // A validated body is a class instance; a job compares plain data.
      fingerprint: { channelId, dto: { ...dto } },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const channel = await this.catalog.findOne(userId, channelId);
    const selection = this.support.resolveSyncSelection(channel, dto);
    const sections = (
      Object.keys(selection) as (keyof TelegramWorkspaceSyncSelection)[]
    ).filter((section) => selection[section]);
    if (!sections.length) {
      throw badRequest(
        'TELEGRAM_CHANNEL_SYNC_NOTHING_SELECTED',
        'Select at least one sync section',
      );
    }
    const { telegramUserAccountId, postLimit } = dto;
    const payload: SyncChannelPayload = {
      options: {
        ...(telegramUserAccountId ? { telegramUserAccountId } : {}),
        ...(postLimit ? { postLimit } : {}),
      },
      sections,
      left: sections,
    };
    return this.jobs.admit({
      ...request,
      // Not the channel itself: its posts are planned while it is read.
      subject: { type: 'CHANNEL_SYNC', id: channelId, title: channel.title },
      payload,
      total: sections.length,
      phase: 'SYNCING',
    });
  }

  /** What a finished sync brought, for the page that asked for it. */
  async outcome(
    userId: string,
    channelId: string,
    jobId: string,
  ): Promise<TelegramChannelSyncOutcome | null> {
    const job = await this.prisma.workspaceJob.findFirst({
      where: {
        id: jobId,
        workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
        kind: SYNC_CHANNEL_KIND,
        subjectId: channelId,
        finishedAt: { not: null },
      },
      select: { result: true },
    });
    if (!job) {
      throw new NotFoundException({
        code: 'WORKSPACE_JOB_NOT_FOUND',
        message: 'Job not found',
      });
    }
    const outcome = job.result as unknown as TelegramChannelSyncOutcome | null;
    return outcome?.status ? outcome : null;
  }
}
