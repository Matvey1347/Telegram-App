import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { badRequest } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  WorkspaceJobStop,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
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
type CreateOptions = { groupId?: string | null; sourceKey?: string };
type Saved = { placements: ScheduledPost[]; lastError?: string | null };

const ACCEPTED = ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'];
const FUTURE = '2100-01-01T10:00:00.000Z';

/**
 * A plan, its posts and the post services, held in memory. As in the real
 * services, a refused scheduling leaves the post failed, and a plan that is
 * not a draft takes no write from the job.
 */
function world(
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
  /** Channel → what its next call answers with. */
  const refusing = new Map<string, Error>();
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
  const store = {
    schedulingState: jest.fn(() =>
      plan.exists
        ? Promise.resolve({
            status: plan.status,
            dto,
            placements: linked(),
            statusById: new Map(posts.map((post) => [post.id, post.status])),
          })
        : Promise.reject(new NotFoundException('gone')),
    ),
    saveDraftPlacements: jest.fn(
      (_workspaceId: string, _id: string, saved: Saved) => {
        if (!plan.exists || plan.status !== 'DRAFT') {
          return Promise.resolve(false);
        }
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
    isDraft: jest.fn(() =>
      Promise.resolve(plan.exists && plan.status === 'DRAFT'),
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
    (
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
    (
      _userId: string,
      channelId: string,
      postId: string,
      dto: { scheduledAt: string },
    ) => {
      const post = posts.find((item) => item.id === postId)!;
      post.at = dto.scheduledAt;
      const refused = refusing.get(channelId);
      post.status = refused ? 'FAILED' : 'SCHEDULED';
      return refused ? Promise.reject(refused) : Promise.resolve({});
    },
  );
  const validate = jest.fn((input: object) => Promise.resolve(input));
  const ports = {
    store,
    validate,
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
    failingCreate,
    store,
    validate,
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
      { phase: 'VALIDATING', completed: 0 },
      { phase: 'SCHEDULING', completed: 1, failed: 0 },
      { phase: 'SCHEDULING', completed: 2, failed: 0 },
      { phase: 'SCHEDULING', completed: 3, failed: 0 },
    ]);
  });

  it('gives each publication of one channel its own step, post and time', async () => {
    const { posts, run } = world(['channel-1'], {
      title: 'Post',
      publisherPublications: ['first', 'second'].map((id, index) => ({
        id,
        post: { title: id, text: 'Text' },
        placements: [
          {
            telegramChannelId: 'channel-1',
            scheduledAt: `2100-01-0${index + 1}T10:00:00.000Z`,
          },
        ],
      })),
    });

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(posts.map((post) => post.key)).toEqual([
      'job-1:first:channel-1',
      'job-1:second:channel-1',
    ]);
    expect(posts.map((post) => post.at)).toEqual([
      '2100-01-01T10:00:00.000Z',
      '2100-01-02T10:00:00.000Z',
    ]);
  });

  it('keeps going past a refused channel and leaves its failed post for a check', async () => {
    const { plan, refusing, run, statuses } = world();
    refusing.set(
      'channel-2',
      badRequest('TELEGRAM_POST_PUBLISH_FAILED', 'Bot has no rights'),
    );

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
          code: 'TELEGRAM_POST_PUBLISH_FAILED',
          message: 'Bot has no rights',
        },
        retryable: false,
      },
    ]);
    expect(statuses()).toEqual([
      'channel-1:SCHEDULED',
      'channel-2:FAILED',
      'channel-3:SCHEDULED',
    ]);
    expect(plan.status).toBe('DRAFT');
    expect(plan.lastError).toBe('Bot has no rights');
  });

  it('performs only the missing step when run again', async () => {
    const world3 = world();
    const { failingCreate, createManagedPost, scheduleManagedPost } = world3;
    failingCreate.set('channel-2', new Error('connection lost'));
    await expect(world3.run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'undefined:channel-2',
          error: { code: 'CROSS_PROMOTION_PLACEMENT_FAILED' },
          retryable: true,
        },
      ],
    });
    failingCreate.clear();
    createManagedPost.mockClear();
    scheduleManagedPost.mockClear();

    await expect(world3.run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(createManagedPost).toHaveBeenCalledTimes(1);
    expect(scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(world3.statuses()).toHaveLength(3);
  });

  it('reports the work of earlier runs and calls nothing when all is done', async () => {
    const { validate, checkpoint, progress, run } = world();
    await run();
    [validate, checkpoint, progress].forEach((mock) => mock.mockClear());

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(progress.mock.calls).toEqual([
      [{ phase: 'VALIDATING', completed: 3 }],
    ]);
    expect(checkpoint).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });

  it('adds no second post after a stop between creating and linking', async () => {
    const { plan, posts, store, run } = world(['channel-1']);
    store.saveDraftPlacements.mockRejectedValueOnce(
      new Error('connection lost'),
    );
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

  it('creates no post for a time that has passed', async () => {
    const { createManagedPost, run } = world(['channel-1'], {
      title: 'Post',
      publisherPlacements: [
        {
          telegramChannelId: 'channel-1',
          scheduledAt: '2001-01-01T10:00:00.000Z',
        },
      ],
    });

    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      failures: [
        {
          error: { code: 'TELEGRAM_POST_SCHEDULE_IN_PAST' },
          retryable: false,
        },
      ],
    });
    expect(createManagedPost).not.toHaveBeenCalled();
  });

  it('marks a step as final when the author has lost access', async () => {
    const { failingCreate, run } = world(['channel-1']);
    failingCreate.set('channel-1', new ForbiddenException('Access denied'));

    const result = await run();

    expect(result.failures).toMatchObject([{ retryable: false }]);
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
    const { plan, validate, createManagedPost, run } = world();
    plan.status = 'CANCELLED';

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
    });
    expect(createManagedPost).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });

  it('leaves alone a plan that was taken for rescheduling during the job', async () => {
    const { plan, scheduleManagedPost, createManagedPost, run } = world();
    scheduleManagedPost.mockImplementationOnce(() => {
      plan.status = 'RESCHEDULING';
      plan.placements = [];
      return Promise.resolve({});
    });

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
    });

    expect(createManagedPost).toHaveBeenCalledTimes(1);
    expect(plan).toMatchObject({ status: 'RESCHEDULING', placements: [] });
  });

  it('does not schedule a post whose plan left the draft state before the link', async () => {
    const { plan, createManagedPost, scheduleManagedPost, run } = world();
    createManagedPost.mockImplementationOnce(() => {
      plan.status = 'CANCELLED';
      return Promise.resolve({ id: 'late', channelId: 'c', status: 'DRAFT' });
    });

    await expect(run()).resolves.toMatchObject({ status: 'FAILED' });

    expect(scheduleManagedPost).not.toHaveBeenCalled();
    expect(createManagedPost).toHaveBeenCalledTimes(1);
  });

  it('fails without a step when the plan can no longer be scheduled', async () => {
    const { plan, validate, createManagedPost, run } = world();
    validate.mockRejectedValueOnce(
      new BadRequestException('Invite link is unavailable'),
    );
    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_INVALID',
    });
    expect(createManagedPost).not.toHaveBeenCalled();
    expect(plan.lastError).toBe('Invite link is unavailable');

    validate.mockRejectedValueOnce(new Error('database is down'));
    await expect(run()).rejects.toThrow('database is down');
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

describe('resolveForWorkspace', () => {
  it('resolves the provider for a request that selected the workspace', async () => {
    class Provider {}
    const instance = new Provider();
    const registered: { request: unknown; contextId: unknown }[] = [];
    const moduleRef = {
      registerRequestByContextId: (request: unknown, contextId: unknown) =>
        registered.push({ request, contextId }),
      resolve: jest.fn(() => Promise.resolve(instance)),
    };

    await expect(
      resolveForWorkspace(
        moduleRef as unknown as ModuleRef,
        Provider,
        'workspace-7',
      ),
    ).resolves.toBe(instance);

    expect(registered).toHaveLength(1);
    expect(registered[0].request).toEqual({
      headers: { 'x-workspace-id': 'workspace-7' },
    });
    expect(moduleRef.resolve).toHaveBeenCalledWith(
      Provider,
      registered[0].contextId,
      { strict: false },
    );
  });
});
