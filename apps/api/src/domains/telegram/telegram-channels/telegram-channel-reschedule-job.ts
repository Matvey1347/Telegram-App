import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { authorizeChannelPostsJob } from './telegram-channel-posts-job-access';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';

export const RESCHEDULE_CHANNEL_KIND = 'posts.reschedule_channel';
const PERMISSION = 'posts.schedule';
const FAILED = 'TELEGRAM_POST_RESCHEDULE_FAILED';
/** Posts that share one read of the Telegram queue and history. */
const CHUNK = 100;

export type RescheduleChannelPayload = {
  posts: {
    id: string;
    title: string;
    /** The Telegram queue IDs the post had when the job was asked for. */
    remoteIds: string[];
  }[];
};

type PostState = {
  id: string;
  status: string;
  telegramScheduledMessageIds: string[];
};

export type RescheduleChannelPorts = {
  posts: (ids: string[]) => Promise<PostState[]>;
  rescheduler: Pick<
    TelegramManagedPostReschedulerService,
    'rescheduleChannelScheduledPosts'
  >;
  authorize: () => Promise<void>;
};

/** A post put into the Telegram queue again has other IDs there. */
const isDone = (
  { remoteIds }: RescheduleChannelPayload['posts'][number],
  post: PostState | undefined,
) =>
  post?.status === 'SCHEDULED' &&
  post.telegramScheduledMessageIds.length > 0 &&
  post.telegramScheduledMessageIds.join() !== remoteIds.join();

/**
 * Checks the schedule of a channel against Telegram post by post and puts the
 * posts into the queue again. A run after a restart takes only the posts that
 * still have their old place. The claims, the send journal and the search for
 * a publication that already happened stay in the rescheduler.
 */
@Injectable()
export class TelegramChannelRescheduleJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: RESCHEDULE_CHANNEL_KIND,
      authorize: (userId, job, action) =>
        authorizeChannelPostsJob(
          this.moduleRef,
          userId,
          job,
          action === 'view' ? 'posts.view' : PERMISSION,
        ),
      run: async (context) => {
        const { workspaceId, subjectId, actorUserId } = context.job;
        // Request-scoped: injecting them would keep this job unregistered.
        const [rescheduler, access] = await Promise.all([
          resolveForWorkspace(
            this.moduleRef,
            TelegramManagedPostReschedulerService,
            workspaceId,
          ),
          resolveForWorkspace(
            this.moduleRef,
            WorkspaceAuthorizationService,
            workspaceId,
          ),
        ]);
        return this.run(context, {
          rescheduler,
          authorize: async () => {
            await access.require(actorUserId, PERMISSION);
          },
          posts: (ids) =>
            this.prisma.telegramManagedPost.findMany({
              where: {
                id: { in: ids },
                workspaceId,
                telegramChannelId: subjectId ?? '',
              },
              select: {
                id: true,
                status: true,
                telegramScheduledMessageIds: true,
              },
            }),
        });
      },
    });
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    { posts, rescheduler, authorize }: RescheduleChannelPorts,
  ): Promise<WorkspaceJobRunResult> {
    const asked = (job.payload as RescheduleChannelPayload).posts;
    const byId = new Map(
      (await posts(asked.map(({ id }) => id))).map((post) => [post.id, post]),
    );
    const left = asked.filter((post) => !isDone(post, byId.get(post.id)));
    const failures = new Map<string, WorkspaceJobStepFailure>();
    const settled = new Set<string>();
    const report = () =>
      progress({
        phase: 'SCHEDULING',
        completed: asked.length - left.length + settled.size - failures.size,
      });

    try {
      await authorize();
      await report();
      for (let from = 0; from < left.length; from += CHUNK) {
        await rescheduler.rescheduleChannelScheduledPosts(
          job.actorUserId,
          job.subjectId ?? '',
          ({ postId, stage, message }) => {
            // The last word about a post wins: a failed clean-up follows it.
            const fail = (code: string, text: string, retryable: boolean) =>
              failures.set(postId!, {
                stepKey: postId!,
                title: asked.find(({ id }) => id === postId)?.title,
                channel: null,
                error: { code, message: text },
                retryable,
              });
            switch (stage) {
              case 'FAILED':
                fail(FAILED, message ?? 'Could not reschedule the post', true);
                break;
              case 'DRAFTED':
                // It has no time any more, and a person has to know.
                fail(
                  'TELEGRAM_POST_RETURNED_TO_DRAFT',
                  'The time of the post has passed: it is a draft again',
                  false,
                );
                break;
              case 'RESCHEDULED':
              case 'ALREADY_PUBLISHED':
              case 'LOCAL_SCHEDULE_PRESERVED':
              case 'NATIVE_SCHEDULE_PRESERVED':
                break;
              default:
                return;
            }
            settled.add(postId!);
          },
          left.slice(from, from + CHUNK).map(({ id }) => id),
          async () => {
            await report();
            await checkpoint();
          },
        );
        await report();
      }
    } catch (error) {
      // A stop and a lost database are not refusals: the job runs again.
      if (!(error instanceof HttpException)) throw error;
      const { code } = structuredErrorPayload(error, FAILED, '');
      return { status: 'FAILED', errorCode: code };
    }

    if (!failures.size) return { status: 'SUCCEEDED' };
    const list = [...failures.values()];
    if (list.length < asked.length)
      return { status: 'PARTIAL', failures: list };
    return { status: 'FAILED', failures: list, errorCode: list[0].error.code };
  }
}
