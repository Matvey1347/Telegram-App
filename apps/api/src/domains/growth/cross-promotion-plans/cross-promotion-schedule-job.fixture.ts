import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ScheduledPost } from './cross-promotion-placement-input';
import {
  CrossPromotionScheduleJob,
  crossPromotionScheduleSteps,
  type CrossPromotionScheduleJobPorts,
} from './cross-promotion-schedule-job';
import type { CreateCrossPromotionPlanDto } from './dto';

type Post = {
  id: string;
  channelId: string;
  status: string;
  key?: string;
  at?: string;
};
type CreateOptions = {
  groupId?: string | null;
  sourceKey?: string;
  onCreated?: (tx: object, postId: string) => Promise<void>;
};
type Saved = { placements: ScheduledPost[]; lastError?: string | null };

const ACCEPTED = ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'];
export const FUTURE = '2100-01-01T10:00:00.000Z';

/**
 * A plan, its posts and the post services, held in memory. As in the real
 * services: a scheduling refused by Telegram leaves the post failed, one
 * refused before Telegram leaves it a draft; the plan reports the statuses
 * of its own posts only; and a job's write is refused for a plan that is not
 * the draft the job last saw, and throws for a post that no longer exists.
 */
export function world(
  channelIds = ['channel-1', 'channel-2', 'channel-3'],
  publicationPost: object = { title: 'Post', text: 'Text' },
) {
  const plan = {
    exists: true,
    status: 'DRAFT',
    placements: [] as ScheduledPost[],
    lastError: null as string | null,
  };
  const posts: Post[] = [];
  let created = 0;
  /** Channel → what its next call answers with. */
  const refusing = new Map<string, Error>();
  const refusingEarly = new Map<string, Error>();
  const failingDelete = new Map<string, Error>();
  const failingCreate = new Map<string, Error>();
  const dto = {
    kind: 'OWN_CHANNELS',
    title: 'Promotion',
    publisherChannelIds: channelIds,
    partnerChannelIds: [],
    targets: [],
    publicationPost,
    scheduledAt: FUTURE,
  } as unknown as CreateCrossPromotionPlanDto;
  const total = crossPromotionScheduleSteps(dto).length;
  const linked = () =>
    plan.placements.filter(({ managedPostId }) =>
      posts.some((post) => post.id === managedPostId),
    );
  const exists = (id: string) => posts.some((post) => post.id === id);
  const holds = (seen: ScheduledPost[]) =>
    plan.exists &&
    plan.status === 'DRAFT' &&
    JSON.stringify(seen) === JSON.stringify(plan.placements);
  const store = {
    schedulingState: jest.fn(() =>
      plan.exists
        ? Promise.resolve({
            status: plan.status,
            dto,
            saved: [...plan.placements],
            placements: linked(),
            statusById: new Map(
              linked().map(({ managedPostId }) => [
                managedPostId,
                posts.find((post) => post.id === managedPostId)!.status,
              ]),
            ),
          })
        : Promise.reject(new NotFoundException('gone')),
    ),
    saveDraftPlacements: jest.fn(
      (
        _workspaceId: string,
        _id: string,
        saved: Saved,
        seen: ScheduledPost[],
      ) => {
        if (!plan.exists) return Promise.resolve(false);
        if (!saved.placements.every((item) => exists(item.managedPostId))) {
          return Promise.reject(
            new BadRequestException(
              'One or more scheduled posts are unavailable',
            ),
          );
        }
        if (!holds(seen)) return Promise.resolve(false);
        plan.placements = [...saved.placements];
        plan.lastError = saved.lastError ?? null;
        const done = linked().filter(({ managedPostId }) =>
          ACCEPTED.includes(
            posts.find((post) => post.id === managedPostId)?.status ?? '',
          ),
        );
        plan.status = done.length === total ? 'SCHEDULED' : 'DRAFT';
        return Promise.resolve(true);
      },
    ),
    holdsDraft: jest.fn(
      (_workspaceId: string, _id: string, seen: ScheduledPost[]) =>
        Promise.resolve(holds(seen)),
    ),
    channelSummaries: jest.fn((_workspaceId: string, ids: string[]) =>
      Promise.resolve(
        ids.map((id) => ({
          id,
          title: `Title of ${id}`,
          avatarPresentation: null,
        })),
      ),
    ),
  };
  const createManagedPost = jest.fn(
    async (
      _userId: string,
      channelId: string,
      _dto: unknown,
      options: CreateOptions,
    ) => {
      const failure = failingCreate.get(channelId);
      if (failure) return Promise.reject(failure);
      const known =
        options.sourceKey &&
        posts.find((post) => post.key === options.sourceKey);
      if (known) return Promise.resolve(known);
      const post: Post = {
        id: `post-${(created += 1)}`,
        channelId,
        status: 'DRAFT',
        key: options.sourceKey,
      };
      posts.push(post);
      try {
        await options.onCreated?.({}, post.id);
      } catch (error) {
        posts.splice(posts.indexOf(post), 1);
        throw error;
      }
      return post;
    },
  );
  const scheduleManagedPost = jest.fn(
    (
      _userId: string,
      channelId: string,
      postId: string,
      dto: { scheduledAt: string },
    ) => {
      const post = posts.find((item) => item.id === postId)!;
      const early = refusingEarly.get(channelId);
      if (early) return Promise.reject(early);
      post.at = dto.scheduledAt;
      const refused = refusing.get(channelId);
      post.status = refused ? 'FAILED' : 'SCHEDULED';
      return refused ? Promise.reject(refused) : Promise.resolve({});
    },
  );
  const deleteManagedPost = jest.fn(
    (_userId: string, channelId: string, postId: string) => {
      const failure = failingDelete.get(channelId);
      if (failure) return Promise.reject(failure);
      const index = posts.findIndex((post) => post.id === postId);
      if (index < 0) return Promise.reject(new NotFoundException('gone'));
      return Promise.resolve(posts.splice(index, 1)[0]);
    },
  );
  const validate = jest.fn((input: object) => Promise.resolve(input));
  const notifyScheduled = jest.fn().mockResolvedValue(undefined);
  const ports = {
    store,
    validate,
    notifyScheduled,
    groups: {
      ensureMutualPromotionGroup: () => Promise.resolve({ id: 'group-1' }),
    },
    posts: { createManagedPost, scheduleManagedPost, deleteManagedPost },
  } as unknown as CrossPromotionScheduleJobPorts;
  const checkpoint = jest.fn(() => Promise.resolve());
  const progress = jest.fn((update: object) =>
    Promise.resolve(update && undefined),
  );
  const job = new CrossPromotionScheduleJob(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const run = () =>
    job.run(
      {
        job: {
          id: 'job-1',
          workspaceId: 'workspace-1',
          actorUserId: 'user-1',
          subjectType: 'CROSS_PROMOTION_PLAN',
          subjectId: 'plan-1',
          payload: null,
          progressTotal: total,
          deadlineAt: null,
          attemptCount: 1,
        },
        checkpoint,
        progress,
      },
      ports,
    );
  const statuses = () =>
    posts.map((post) => `${post.channelId}:${post.status}`);
  return {
    plan,
    posts,
    refusing,
    refusingEarly,
    failingCreate,
    failingDelete,
    store,
    validate,
    createManagedPost,
    scheduleManagedPost,
    deleteManagedPost,
    checkpoint,
    progress,
    notifyScheduled,
    run,
    statuses,
  };
}
