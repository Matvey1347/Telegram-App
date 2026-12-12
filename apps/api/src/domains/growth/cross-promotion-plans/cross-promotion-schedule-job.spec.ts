import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { badRequest } from '../../../common/http/structured-http-error';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  WorkspaceJobStop,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import {
  CrossPromotionScheduleJob,
  type CrossPromotionScheduleJobPorts,
} from './cross-promotion-schedule-job';
import type { CreateCrossPromotionPlanDto } from './dto';

type Post = { id: string; channelId: string; status: string; key?: string };
type CreateOptions = { groupId?: string | null; sourceKey?: string };

const ACCEPTED = ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'];

/** A plan, its posts and the post services, held in memory. */
function world(channelIds = ['channel-1', 'channel-2', 'channel-3']) {
  const plan = {
    exists: true,
    status: 'DRAFT',
    placements: [] as ScheduledPost[],
    lastError: null as string | null,
  };
  const posts: Post[] = [];
  const refusing = new Set<string>();
  const dto = {
    kind: 'OWN_CHANNELS',
    title: 'Promotion',
    publisherChannelIds: channelIds,
    partnerChannelIds: [],
    targets: [],
    publicationPost: { title: 'Post', text: 'Text' },
    scheduledAt: '2030-01-01T10:00:00.000Z',
  } as unknown as CreateCrossPromotionPlanDto;
  const linked = () =>
    plan.placements.filter(({ managedPostId }) =>
      posts.some((post) => post.id === managedPostId),
    );
  const store = {
    schedulingState: jest.fn(() => {
      if (!plan.exists) return Promise.reject(new NotFoundException('gone'));
      return Promise.resolve({
        status: plan.status,
        dto,
        placements: linked(),
        statusById: new Map(posts.map((post) => [post.id, post.status])),
      });
    }),
    savePlacements: jest.fn(
      (
        _workspaceId: string,
        _id: string,
        saved: { placements: ScheduledPost[]; lastError?: string | null },
      ) => {
        plan.placements = [...saved.placements];
        plan.lastError = saved.lastError ?? null;
        const done = linked().filter(({ managedPostId }) =>
          ACCEPTED.includes(
            posts.find((post) => post.id === managedPostId)?.status ?? '',
          ),
        );
        plan.status = done.length === channelIds.length ? 'SCHEDULED' : 'DRAFT';
        return Promise.resolve({});
      },
    ),
    channelSummaries: jest.fn((_workspaceId, ids: string[]) =>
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
    (
      _userId: string,
      channelId: string,
      _dto: unknown,
      options: CreateOptions,
    ) => {
      const known =
        options.sourceKey &&
        posts.find((post) => post.key === options.sourceKey);
      if (known) return Promise.resolve(known);
      const post: Post = {
        id: `post-${posts.length + 1}`,
        channelId,
        status: 'DRAFT',
        key: options.sourceKey,
      };
      posts.push(post);
      return Promise.resolve(post);
    },
  );
  const scheduleManagedPost = jest.fn(
    (_userId: string, channelId: string, postId: string) => {
      if (refusing.has(channelId)) {
        return Promise.reject(
          badRequest('TELEGRAM_PUBLICATION_SLOT_OCCUPIED', 'Slot is taken'),
        );
      }
      posts.find((post) => post.id === postId)!.status = 'SCHEDULED';
      return Promise.resolve({});
    },
  );
  const ports = {
    store,
    groups: {
      ensureMutualPromotionGroup: () => Promise.resolve({ id: 'group-1' }),
    },
    posts: { createManagedPost, scheduleManagedPost },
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
          progressTotal: channelIds.length,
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
    store,
    createManagedPost,
    scheduleManagedPost,
    checkpoint,
    progress,
    run,
    statuses,
  };
}

describe('CrossPromotionScheduleJob', () => {
  it('creates and schedules one post per channel and reports each step', async () => {
    const { plan, posts, progress, run, statuses } = world();

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(statuses()).toEqual([
      'channel-1:SCHEDULED',
      'channel-2:SCHEDULED',
      'channel-3:SCHEDULED',
    ]);
    expect(plan.status).toBe('SCHEDULED');
    expect(plan.placements).toHaveLength(3);
    expect(posts.map((post) => post.key)).toEqual([
      'job-1:undefined:channel-1',
      'job-1:undefined:channel-2',
      'job-1:undefined:channel-3',
    ]);
    expect(progress.mock.calls.map(([update]) => update)).toEqual([
      { phase: 'SCHEDULING', completed: 1, failed: 0 },
      { phase: 'SCHEDULING', completed: 2, failed: 0 },
      { phase: 'SCHEDULING', completed: 3, failed: 0 },
    ]);
  });

  it('keeps going past a refused channel and names it in the outcome', async () => {
    const { plan, refusing, run, statuses } = world();
    refusing.add('channel-2');

    const result = await run();

    expect(result.status).toBe('PARTIAL');
    expect(result.failures).toEqual([
      {
        stepKey: 'undefined:channel-2',
        channel: {
          id: 'channel-2',
          title: 'Title of channel-2',
          avatarPresentation: null,
        },
        error: {
          code: 'TELEGRAM_PUBLICATION_SLOT_OCCUPIED',
          message: 'Slot is taken',
        },
        retryable: true,
      },
    ]);
    expect(statuses()).toEqual([
      'channel-1:SCHEDULED',
      'channel-2:DRAFT',
      'channel-3:SCHEDULED',
    ]);
    expect(plan.status).toBe('DRAFT');
    expect(plan.lastError).toBe('Slot is taken');
  });

  it('performs only the missing step when run again', async () => {
    const { refusing, createManagedPost, scheduleManagedPost, run, statuses } =
      world();
    refusing.add('channel-2');
    await run();
    refusing.clear();
    createManagedPost.mockClear();
    scheduleManagedPost.mockClear();

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(createManagedPost).not.toHaveBeenCalled();
    expect(scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(statuses()).toHaveLength(3);
  });

  it('adds no second post after a stop between creating and linking', async () => {
    const { plan, posts, store, run } = world(['channel-1']);
    store.savePlacements.mockRejectedValueOnce(new Error('connection lost'));
    await run();
    expect(posts).toHaveLength(1);
    plan.placements = [];

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(posts).toHaveLength(1);
    expect(plan.placements.map((item) => item.managedPostId)).toEqual([
      posts[0].id,
    ]);
  });

  it('does not send again a post that failed in Telegram', async () => {
    const { plan, posts, checkpoint, scheduleManagedPost, run } = world([
      'channel-1',
    ]);
    posts.push({ id: 'post-1', channelId: 'channel-1', status: 'FAILED' });
    plan.placements = [
      { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
    ];

    const result = await run();

    expect(scheduleManagedPost).not.toHaveBeenCalled();
    expect(checkpoint).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_SCHEDULE_FAILED',
      failures: [
        {
          error: { code: 'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK' },
          retryable: false,
        },
      ],
    });
  });

  it('stops before the next channel when the job is cancelled', async () => {
    const { plan, checkpoint, run, statuses } = world();
    checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new WorkspaceJobStop('cancel'));

    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);

    expect(statuses()).toEqual(['channel-1:SCHEDULED']);
    expect(plan.placements).toHaveLength(1);
  });

  it('creates nothing for a plan that is no longer a draft', async () => {
    const { plan, createManagedPost, run } = world();
    plan.status = 'CANCELLED';

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
    });
    expect(createManagedPost).not.toHaveBeenCalled();
  });

  it('fails for a removed plan and passes on a read error', async () => {
    const { plan, store, run } = world();
    plan.exists = false;
    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND',
    });

    store.schedulingState.mockRejectedValueOnce(new Error('database is down'));
    await expect(run()).rejects.toThrow('database is down');
  });

  it('registers its kind when the module starts', async () => {
    const module = await Test.createTestingModule({
      providers: [
        CrossPromotionScheduleJob,
        WorkspaceJobRegistry,
        { provide: PrismaService, useValue: {} },
        { provide: CrossPromotionPlanReadService, useValue: {} },
        { provide: CrossPromotionPublicationPostResolverService, useValue: {} },
      ],
    }).compile();
    await module.init();

    const kind = module
      .get(WorkspaceJobRegistry)
      .get('cross_promotion.schedule');
    expect(kind).toBeDefined();
    await expect(
      kind?.authorize('user-2', {} as never, 'manage'),
    ).resolves.toBe(true);
  });
});
