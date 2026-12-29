import { Injectable } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { ScheduleManagedPostsBatchDto } from './dto';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import {
  SCHEDULE_BATCH_KIND,
  type ScheduleBatchPayload,
} from './telegram-post-schedule-batch-job';

/** Accepts the scheduling of several posts of a channel as a job. */
@Injectable()
export class TelegramPostScheduleBatchAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly bulk: TelegramManagedPostBulkService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    channelId: string,
    { items }: ScheduleManagedPostsBatchDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: SCHEDULE_BATCH_KIND,
      idempotencyKey,
      fingerprint: { channelId, items },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const { channel, postById } = await this.bulk.checkScheduleBatch(
      userId,
      channelId,
      { items },
    );
    const payload: ScheduleBatchPayload = {
      askedAt: new Date().toISOString(),
      items: items.map((item) => {
        const post = postById.get(item.postId)!;
        return {
          ...item,
          title: post.title,
          previousAt:
            post.status === 'SCHEDULED'
              ? (post.scheduledAt?.toISOString() ?? null)
              : null,
        };
      }),
    };
    return this.jobs.admit({
      ...request,
      subject: {
        type: 'TELEGRAM_CHANNEL',
        id: channelId,
        title: channel.title,
      },
      payload,
      total: items.length,
      phase: 'SCHEDULING',
      deadlineAt: new Date(
        Math.min(...items.map((item) => Date.parse(item.scheduledAt))),
      ),
    });
  }
}
