import { Injectable } from '@nestjs/common';
import type {
  ScheduleManagedPostsBatchItem,
  WorkspaceJobAdmission,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type {
  ScheduleManagedPostsBatchDto,
  SchedulePostGroupSequenceDto,
} from './dto';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import {
  SCHEDULE_BATCH_KIND,
  type ScheduleBatchPayload,
} from './telegram-post-schedule-batch-job';

type Plan = {
  channel: { id: string; title: string };
  posts: (Omit<ScheduleManagedPostsBatchItem, 'postId'> & {
    post: {
      id: string;
      title: string;
      status: string;
      scheduledAt: Date | null;
    };
  })[];
};

/** Accepts the scheduling of several posts of a channel as a job. */
@Injectable()
export class TelegramPostScheduleBatchAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly bulk: TelegramManagedPostBulkService,
    private readonly groups: TelegramManagedPostGroupBulkService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  /** Posts whose times the person has chosen. */
  admit(
    userId: string,
    channelId: string,
    { items }: ScheduleManagedPostsBatchDto,
    idempotencyKey: string | undefined,
  ) {
    return this.accept(
      userId,
      idempotencyKey,
      { channelId, items },
      async () => {
        const { channel, postById } = await this.bulk.checkScheduleBatch(
          userId,
          channelId,
          { items },
        );
        return {
          channel: { id: channelId, title: channel.title },
          posts: items.map(({ postId, ...time }) => ({
            ...time,
            post: postById.get(postId)!,
          })),
        };
      },
    );
  }

  /** The posts of a group, one after another with a pause between them. */
  admitSequence(
    userId: string,
    groupId: string,
    dto: SchedulePostGroupSequenceDto,
    idempotencyKey: string | undefined,
  ) {
    return this.accept(userId, idempotencyKey, { groupId, ...dto }, () =>
      this.groups.planPostGroupSequence(userId, groupId, dto),
    );
  }

  /** `plan` checks the request and is not asked for a repeat of an old one. */
  private async accept(
    userId: string,
    idempotencyKey: string | undefined,
    fingerprint: object,
    plan: () => Promise<Plan>,
  ): Promise<WorkspaceJobAdmission> {
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: SCHEDULE_BATCH_KIND,
      idempotencyKey,
      fingerprint,
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const { channel, posts } = await plan();
    const payload: ScheduleBatchPayload = {
      askedAt: new Date().toISOString(),
      items: posts.map(({ post, ...time }) => ({
        ...time,
        postId: post.id,
        title: post.title,
        previousAt:
          post.status === 'SCHEDULED'
            ? (post.scheduledAt?.toISOString() ?? null)
            : null,
      })),
    };
    return this.jobs.admit({
      ...request,
      subject: { type: 'TELEGRAM_CHANNEL', ...channel },
      payload,
      total: posts.length,
      phase: 'SCHEDULING',
      deadlineAt: new Date(
        Math.min(...posts.map(({ scheduledAt }) => Date.parse(scheduledAt))),
      ),
    });
  }
}
