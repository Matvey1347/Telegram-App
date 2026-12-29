import { ConflictException, NotFoundException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { CrossPromotionRemovalJob } from './cross-promotion-removal-job';
import { planUnavailable } from './cross-promotion-plan-lock';

const at = (minute: number) => new Date(Date.UTC(2100, 0, 1, 10, minute));
const post = (id: string, telegramChannelId: string, minute: number) => ({
  id,
  telegramChannelId,
  scheduledAt: at(minute),
  removed: false,
});
type Post = ReturnType<typeof post>;

function setup(posts: Post[]) {
  const context = {
    workspaceId: 'w1',
    remotePosts: posts,
    overdueNativePosts: [] as { id: string; telegramChannelId: string }[],
    halfAdded: false,
  };
  const plans = {
    removalContext: jest.fn(() => Promise.resolve(context)),
    remove: jest.fn().mockResolvedValue({ id: 'plan-1' }),
  };
  /** Posts Telegram refuses to give up. */
  const refused = new Set<string>();
  const remoteDeletion = {
    deletePublishedManagedPosts: jest.fn(
      ({ managedPostIds }: { managedPostIds: string[] }) => {
        const results = managedPostIds.map((postId) => ({
          postId,
          success: !refused.has(postId),
        }));
        for (const item of posts)
          if (managedPostIds.includes(item.id) && !refused.has(item.id))
            item.removed = true;
        return Promise.resolve({
          results,
          failed: results.filter(({ success }) => !success).length,
        });
      },
    ),
  };
  const ports = {
    plans,
    remoteDeletion,
    posts: { verifyManagedPostTelegramId: jest.fn().mockResolvedValue({}) },
    channelSummaries: jest.fn((ids: string[]) =>
      Promise.resolve(
        ids.map((id) => ({ id, title: id, avatarPresentation: null })),
      ),
    ),
  };
  const run = {
    job: {
      id: 'job-1',
      workspaceId: 'w1',
      actorUserId: 'u1',
      subjectId: 'plan-1',
      progressTotal: Math.max(1, posts.length),
    },
    checkpoint: jest.fn().mockResolvedValue(undefined),
    progress: jest.fn().mockResolvedValue(undefined),
  };
  const authorization = { can: jest.fn().mockResolvedValue(false) };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue({ createdByUserId: 'u1' }),
    },
  };
  const job = new CrossPromotionRemovalJob(
    prisma as never,
    {} as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn().mockResolvedValue(authorization),
    } as never,
  );
  const rounds = () =>
    remoteDeletion.deletePublishedManagedPosts.mock.calls.map(
      ([{ managedPostIds }]) => managedPostIds,
    );
  return {
    ...{ context, plans, ports, refused, run, job, authorization, rounds },
    start: () => job.run(run as never, ports as never),
  };
}

const eight = () =>
  Array.from({ length: 8 }, (_, i) => post(`p${i}`, `c${i % 2}`, 10 - i));

describe('CrossPromotionRemovalJob', () => {
  it('removes the posts in checked rounds, the soonest first, and the plan last', async () => {
    const { start, rounds, run, plans, ports } = setup(eight());

    await expect(start()).resolves.toEqual({ status: 'SUCCEEDED' });

    // One post per channel in a round: progress is seen, channels stay parallel.
    expect(rounds()).toEqual([
      ['p7', 'p6'],
      ['p5', 'p4'],
      ['p3', 'p2'],
      ['p1', 'p0'],
    ]);
    expect(
      ports.remoteDeletion.deletePublishedManagedPosts,
    ).toHaveBeenCalledWith({
      workspaceId: 'w1',
      managedPostIds: ['p7', 'p6'],
      exactNativeSchedules: true,
    });
    expect(
      run.progress.mock.calls.map(
        ([value]: [{ completed: number }]) => value.completed,
      ),
    ).toEqual([0, 2, 4, 6, 8, 8, 8]);
    // Before each round and before the record itself.
    expect(run.checkpoint).toHaveBeenCalledTimes(5);
    expect(plans.remove).toHaveBeenCalledTimes(1);
  });

  it('never asks more than five channels at once', async () => {
    const { start, rounds } = setup(
      Array.from({ length: 7 }, (_, i) => post(`p${i}`, `c${i}`, i)),
    );
    await start();
    expect(rounds().map((ids) => ids.length)).toEqual([5, 2]);
  });

  it('keeps the plan when Telegram refuses one post, and names its channel', async () => {
    const { start, refused, plans, run } = setup(eight());
    refused.add('p4');

    await expect(start()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED',
      failures: [
        expect.objectContaining({
          stepKey: 'p4',
          channel: { id: 'c0', title: 'c0', avatarPresentation: null },
          retryable: true,
        }),
      ],
    });

    expect(plans.remove).not.toHaveBeenCalled();
    expect(run.progress).toHaveBeenLastCalledWith({
      phase: 'DELETING',
      completed: 7,
      failed: 1,
    });
  });

  it('continues after a stop without cancelling a removed post again', async () => {
    const { start, run, rounds, plans } = setup(eight());
    const stop = new WorkspaceJobStop('shutdown');
    run.checkpoint.mockResolvedValueOnce(undefined).mockRejectedValueOnce(stop);
    await expect(start()).rejects.toBe(stop);
    expect(plans.remove).not.toHaveBeenCalled();

    await expect(start()).resolves.toEqual({ status: 'SUCCEEDED' });

    const asked = rounds().flat();
    expect(asked).toHaveLength(8);
    expect(new Set(asked).size).toBe(8);
  });

  it('succeeds when an earlier run removed the plan and died before saying so', async () => {
    const { start, plans, rounds } = setup([]);
    plans.removalContext.mockRejectedValue(new NotFoundException());
    await expect(start()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(rounds()).toEqual([]);
  });

  it('counts a failed call as an unconfirmed post, not as a broken job', async () => {
    const { start, ports, plans } = setup([post('p1', 'c1', 1)]);
    ports.remoteDeletion.deletePublishedManagedPosts.mockRejectedValue(
      new Error('connection lost'),
    );
    await expect(start()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED',
    });
    expect(plans.remove).not.toHaveBeenCalled();
  });

  it('reconciles an overdue native post before anything is removed', async () => {
    const { start, context, ports, rounds } = setup([post('p1', 'c1', 1)]);
    context.overdueNativePosts = [{ id: 'p1', telegramChannelId: 'c1' }];
    const verify = ports.posts.verifyManagedPostTelegramId;

    verify.mockRejectedValueOnce(new Error('unavailable'));
    await expect(start()).resolves.toMatchObject({ status: 'FAILED' });
    expect(rounds()).toEqual([]);

    await expect(start()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(verify).toHaveBeenLastCalledWith('u1', 'c1', 'p1', true);
  });

  it('keeps a plan whose addition stopped halfway', async () => {
    const { start, context, rounds, plans } = setup([post('p1', 'c1', 1)]);
    context.halfAdded = true;
    await expect(start()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED',
    });
    expect(rounds()).toEqual([]);
    expect(plans.remove).not.toHaveBeenCalled();
  });

  it('reports why the record itself could not be removed', async () => {
    const { start, plans } = setup([]);
    plans.remove.mockRejectedValue(
      new ConflictException({
        code: 'CROSS_PROMOTION_PLAN_CHANGED',
        message: 'changed',
      }),
    );
    await expect(start()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_CHANGED',
    });
  });

  it.each(['55P03', 'P1017'])(
    'lets the job retry a transient plan lock failure %s',
    async (code) => {
      const { start, plans } = setup([]);
      const failure = planUnavailable('plan-1', { code });
      plans.remove.mockRejectedValue(failure);
      await expect(start()).rejects.toBe(failure);
    },
  );

  it('lets a member cancel or retry only with the right to delete this plan', async () => {
    const { job, authorization } = setup([]);
    const target = {
      id: 'j1',
      workspaceId: 'w1',
      actorUserId: 'u1',
      subjectType: 'CROSS_PROMOTION_PLAN',
      subjectId: 'plan-1',
    };
    const grant = (...granted: string[]) =>
      authorization.can.mockImplementation((_user: string, key: string) =>
        Promise.resolve(granted.includes(key)),
      );
    grant();
    await expect(job.authorize('u1', target, 'view')).resolves.toBe(true);
    await expect(job.authorize('u1', target, 'manage')).resolves.toBe(false);
    grant('advertising.deleteAny');
    await expect(job.authorize('u2', target, 'manage')).resolves.toBe(true);
    grant('advertising.deleteOwn');
    await expect(job.authorize('u1', target, 'manage')).resolves.toBe(true);
    await expect(job.authorize('u2', target, 'manage')).resolves.toBe(false);
  });
});
