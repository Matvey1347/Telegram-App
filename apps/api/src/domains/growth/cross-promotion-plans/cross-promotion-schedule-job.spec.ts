import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { badRequest } from '../../../common/http/structured-http-error';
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
type CreateOptions = {
  groupId?: string | null;
  sourceKey?: string;
  onCreated?: (tx: object, postId: string) => Promise<void>;
};
type Saved = { placements: ScheduledPost[]; lastError?: string | null };

const ACCEPTED = ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'];
const FUTURE = '2100-01-01T10:00:00.000Z';

/**
 * A plan, its posts and the post services, held in memory. As in the real
 * services: a scheduling refused by Telegram leaves the post failed, one
 * refused before Telegram leaves it a draft; the plan reports the statuses
 * of its own posts only; and a job's write is refused for a plan that is not
 * the draft the job last saw, and throws for a post that no longer exists.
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

describe('CrossPromotionScheduleJob', () => {
  it('starts one confirmation after scheduling without waiting for Telegram', async () => {
    const { run, notifyScheduled } = world();
    notifyScheduled.mockImplementation(() => new Promise(() => {}));
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(notifyScheduled).toHaveBeenCalledTimes(1);
    expect(notifyScheduled).toHaveBeenCalledWith('user-1', 'plan-1');
  });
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

  it('rolls back the draft on link failure and creates exactly one linked post on retry', async () => {
    const { plan, posts, store, run } = world(['channel-1']);
    store.saveDraftPlacements.mockRejectedValueOnce(
      new Error('connection lost'),
    );
    // Not a failed step: the runner repeats the run from the records.
    await expect(run()).rejects.toThrow('connection lost');
    expect(posts).toEqual([]);
    expect(plan.placements).toEqual([]);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(posts).toHaveLength(1);
    expect(plan.placements.map((item) => item.managedPostId)).toEqual([
      posts[0].id,
    ]);
  });

  it('links an existing keyed draft left by an older run', async () => {
    const { plan, posts, scheduleManagedPost, run } = world(['channel-1']);
    posts.push({
      id: 'existing-draft',
      channelId: 'channel-1',
      status: 'DRAFT',
      key: 'job-1:undefined:channel-1',
    });

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(posts.map(({ id }) => id)).toEqual(['existing-draft']);
    expect(plan.placements).toMatchObject([
      { managedPostId: 'existing-draft' },
    ]);
    expect(scheduleManagedPost).toHaveBeenCalledTimes(1);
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

  // Regression of the draft activated with an old plan anchor: the posts take
  // the time of their own placement, never the passed anchor.
  it('creates and schedules all five posts of a draft whose plan anchor has passed', async () => {
    const channelIds = Array.from(
      { length: 5 },
      (_, index) => `channel-${index + 1}`,
    );
    const publicationPost = {
      title: 'Post',
      text: 'Text',
      publisherPlacements: channelIds.map((telegramChannelId) => ({
        telegramChannelId,
        scheduledAt: FUTURE,
      })),
    };
    const steps = crossPromotionScheduleSteps({
      kind: 'OWN_CHANNELS',
      title: 'Promotion',
      publisherChannelIds: channelIds,
      partnerChannelIds: [],
      targets: [],
      publicationPost,
      scheduledAt: '2001-01-01T10:00:00.000Z',
    } as unknown as CreateCrossPromotionPlanDto);
    expect(steps.map((step) => step.scheduledAt)).toEqual(
      channelIds.map(() => FUTURE),
    );

    const { plan, statuses, run } = world(channelIds, publicationPost);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(statuses()).toEqual(channelIds.map((id) => `${id}:SCHEDULED`));
    expect(plan.status).toBe('SCHEDULED');
    expect(plan.placements).toHaveLength(5);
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
      failures: [],
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
    });
    expect(createManagedPost).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });

  describe('when the plan changes under the job', () => {
    /** Runs `change` while Telegram is answering for the first post. */
    const duringFirstScheduling = (
      { scheduleManagedPost }: ReturnType<typeof world>,
      change: () => void,
    ) => {
      const schedule = scheduleManagedPost.getMockImplementation()!;
      scheduleManagedPost.mockImplementationOnce((...args) => {
        change();
        return schedule(...args);
      });
    };
    const foreign: ScheduledPost[] = [
      { telegramChannelId: 'channel-1', managedPostId: 'foreign' },
    ];

    it('removes its scheduled post from a plan that dropped it and stops', async () => {
      const all = world();
      const { plan, posts, createManagedPost, run } = all;
      duringFirstScheduling(all, () => {
        plan.status = 'RESCHEDULING';
        plan.placements = [];
      });

      await expect(run()).resolves.toEqual({
        status: 'FAILED',
        failures: [],
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      });

      expect(createManagedPost).toHaveBeenCalledTimes(1);
      expect(posts).toEqual([]);
      expect(plan).toMatchObject({ status: 'RESCHEDULING', placements: [] });
    });

    it('does not write over a plan that was rewritten and is a draft again', async () => {
      const all = world();
      const { plan, posts, createManagedPost, progress, run } = all;
      posts.push({ id: 'foreign', channelId: 'channel-1', status: 'DRAFT' });
      duringFirstScheduling(all, () => {
        plan.placements = foreign;
      });

      await expect(run()).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      });

      expect(createManagedPost).toHaveBeenCalledTimes(1);
      expect(plan).toMatchObject({ status: 'DRAFT', placements: foreign });
      expect(posts.map((post) => post.id)).toEqual(['foreign']);
      expect(progress).toHaveBeenLastCalledWith({
        phase: 'SCHEDULING',
        completed: 0,
        failed: 0,
      });
    });

    it('leaves its post to a plan that still holds it', async () => {
      const all = world();
      const { plan, deleteManagedPost, run, statuses } = all;
      duringFirstScheduling(all, () => {
        plan.status = 'RESCHEDULING';
      });

      await expect(run()).resolves.toMatchObject({
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      });

      expect(deleteManagedPost).not.toHaveBeenCalled();
      expect(statuses()).toEqual(['channel-1:SCHEDULED']);
    });

    it('reports a post it could not remove as one to check by hand', async () => {
      const all = world();
      const { plan, failingDelete, run, statuses } = all;
      failingDelete.set('channel-1', new Error('Telegram is unavailable'));
      duringFirstScheduling(all, () => {
        plan.status = 'RESCHEDULING';
        plan.placements = [];
      });

      await expect(run()).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        failures: [
          {
            stepKey: 'undefined:channel-1',
            error: { code: 'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK' },
            retryable: false,
          },
        ],
      });
      expect(statuses()).toEqual(['channel-1:SCHEDULED']);
    });

    it('schedules nothing more once the plan was cancelled during a failed step', async () => {
      const { plan, posts, scheduleManagedPost, run, statuses } = world([
        'channel-1',
        'channel-2',
      ]);
      ['channel-1', 'channel-2'].forEach((channelId, index) => {
        posts.push({ id: `linked-${index}`, channelId, status: 'DRAFT' });
        plan.placements.push({
          telegramChannelId: channelId,
          managedPostId: `linked-${index}`,
        });
      });
      scheduleManagedPost.mockImplementationOnce(() => {
        plan.status = 'CANCELLED';
        return Promise.reject(new Error('connection lost'));
      });

      await expect(run()).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        failures: [{ stepKey: 'undefined:channel-1' }],
      });

      expect(scheduleManagedPost).toHaveBeenCalledTimes(1);
      expect(statuses()).toEqual(['channel-1:DRAFT', 'channel-2:DRAFT']);
    });

    it('rolls back the draft when the plan leaves the draft state before the link', async () => {
      const { plan, posts, createManagedPost, scheduleManagedPost, run } =
        world();
      const create = createManagedPost.getMockImplementation()!;
      createManagedPost.mockImplementationOnce((...args) => {
        plan.status = 'CANCELLED';
        return create(...args);
      });

      await expect(run()).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      });

      expect(scheduleManagedPost).not.toHaveBeenCalled();
      expect(createManagedPost).toHaveBeenCalledTimes(1);
      expect(posts).toEqual([]);
    });

    it('starts over from the records when one of its posts was deleted', async () => {
      const { plan, posts, createManagedPost, run, statuses } = world();
      const create = createManagedPost.getMockImplementation()!;
      createManagedPost
        .mockImplementationOnce(create)
        .mockImplementationOnce((...args) => {
          posts.splice(0, 1);
          return create(...args);
        });

      await expect(run()).rejects.toThrow(
        'One or more scheduled posts are unavailable',
      );
      expect(createManagedPost).toHaveBeenCalledTimes(2);

      await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
      expect(statuses().sort()).toEqual([
        'channel-1:SCHEDULED',
        'channel-2:SCHEDULED',
        'channel-3:SCHEDULED',
      ]);
      expect(plan.placements).toHaveLength(3);
    });

    it('fails as not found when the plan is removed before the outcome is read', async () => {
      const { plan, progress, run } = world(['channel-1']);
      progress
        .mockImplementationOnce(() => Promise.resolve(undefined))
        .mockImplementationOnce(() => {
          plan.exists = false;
          return Promise.resolve(undefined);
        });

      await expect(run()).resolves.toEqual({
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND',
      });
    });
  });

  it('offers a repeat for a post refused before it reached Telegram', async () => {
    const { refusingEarly, run, statuses } = world();
    refusingEarly.set(
      'channel-2',
      badRequest('TELEGRAM_POST_INVALID', 'The post has no text'),
    );

    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'undefined:channel-2',
          error: { code: 'TELEGRAM_POST_INVALID' },
          retryable: true,
        },
      ],
    });
    expect(statuses()).toEqual([
      'channel-1:SCHEDULED',
      'channel-2:DRAFT',
      'channel-3:SCHEDULED',
    ]);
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
