import { BadRequestException, Injectable } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import {
  RESCHEDULE_CHANNEL_KIND,
  type RescheduleChannelPayload,
} from './telegram-channel-reschedule-job';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';

/** Accepts the check and repair of the whole schedule of a channel as a job. */
@Injectable()
export class TelegramChannelRescheduleAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly rescheduler: TelegramManagedPostReschedulerService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    channelId: string,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: RESCHEDULE_CHANNEL_KIND,
      idempotencyKey,
      fingerprint: { channelId },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const { channel, posts } = await this.rescheduler.planChannelReschedule(
      userId,
      channelId,
    );
    if (!posts.length) {
      throw new BadRequestException({
        code: 'TELEGRAM_POST_NOTHING_TO_RESCHEDULE',
        message: 'The channel has no scheduled posts',
      });
    }
    const payload: RescheduleChannelPayload = {
      posts: posts.map(({ id, title, telegramScheduledMessageIds }) => ({
        id,
        title,
        remoteIds: telegramScheduledMessageIds,
      })),
    };
    return this.jobs.admit({
      ...request,
      subject: { type: 'TELEGRAM_CHANNEL', ...channel },
      payload,
      total: posts.length,
      phase: 'SCHEDULING',
    });
  }
}
