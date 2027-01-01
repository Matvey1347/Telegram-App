import { ConflictException, NotFoundException } from '@nestjs/common';
import { telegramPostsConflict } from '../../telegram/telegram-channels/telegram-posts.errors';
import type { WorkspaceJobRunContext } from '../../operations/workspace-jobs/workspace-job-registry.service';
import {
  CrossPromotionRescheduleJob,
  type CrossPromotionRescheduleJobPorts,
} from './cross-promotion-reschedule-job';

type State = Awaited<
  ReturnType<CrossPromotionRescheduleJobPorts['store']['cleanupState']>
>;

const context = {
  job: {
    id: 'job-1',
    workspaceId: 'ws-1',
    actorUserId: 'user-1',
    subjectId: 'plan-1',
  },
  checkpoint: jest.fn(() => Promise.resolve()),
  progress: jest.fn(() => Promise.resolve()),
} as unknown as WorkspaceJobRunContext;

/** A plan taken for rescheduling with one published and one unpublished post. */
function setup(
  overrides: {
    state?: State;
    deletion?: {
      failed: number;
      results: { success: boolean; error?: string }[];
    };
  } = {},
) {
  const calls: string[] = [];
  const state: State =
    overrides.state === undefined
      ? {
          status: 'RESCHEDULING',
          claimType: 'RESCHEDULING',
          revision: 7,
          placements: [
            { telegramChannelId: 'c1', managedPostId: 'remote-post' },
            { telegramChannelId: 'c2', managedPostId: 'local-post' },
          ],
          remotePostIds: ['remote-post'],
          cancelledPostIds: [],
          inFlightPostIds: [],
        }
      : overrides.state;
  const ports: CrossPromotionRescheduleJobPorts = {
    store: {
      cleanupState: jest.fn(() => Promise.resolve(state)),
      finishCleanup: jest.fn(() => {
        calls.push('finish');
        return Promise.resolve(true);
      }),
    },
    remoteDeletion: {
      deletePublishedManagedPosts: jest.fn(() => {
        calls.push('remote');
        return Promise.resolve({
          deleted: 1,
          skipped: 0,
          failed: 0,
          results: [],
          ...overrides.deletion,
        });
      }),
    } as unknown as CrossPromotionRescheduleJobPorts['remoteDeletion'],
    posts: {
      deleteManagedPost: jest.fn(
        (_user: string, _channel: string, id: string) => {
          calls.push(`local:${id}`);
          return Promise.resolve();
        },
      ),
    } as unknown as CrossPromotionRescheduleJobPorts['posts'],
    schedule: jest.fn(() => {
      calls.push('schedule');
      return Promise.resolve({ status: 'SUCCEEDED' as const });
    }),
  };
  return {
    ports,
    calls,
    run: () =>
      new (CrossPromotionRescheduleJob as unknown as new () => CrossPromotionRescheduleJob)().run(
        context,
        ports,
      ),
  };
}

describe('CrossPromotionRescheduleJob', () => {
  it('removes the old posts, frees the plan as a draft, then schedules the new ones', async () => {
    const { run, calls, ports } = setup();
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['remote', 'local:local-post', 'finish', 'schedule']);
    expect(ports.store.finishCleanup).toHaveBeenCalledWith('ws-1', 'plan-1', 7);
    expect(
      ports.remoteDeletion.deletePublishedManagedPosts,
    ).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      managedPostIds: ['remote-post'],
    });
  });

  // Regression #9481: a cancelled native schedule was left behind as PUBLISHED.
  it('drops the record of a cancelled post that never went out', async () => {
    const { run, calls, ports } = setup();
    const state = (await ports.store.cleanupState('ws-1', 'plan-1'))!;
    (ports.store.cleanupState as jest.Mock)
      .mockResolvedValueOnce(state)
      .mockResolvedValueOnce(state)
      .mockResolvedValue({ ...state, cancelledPostIds: ['remote-post'] });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual([
      'remote',
      'local:local-post',
      'local:remote-post',
      'finish',
      'schedule',
    ]);
    expect(ports.posts.deleteManagedPost).toHaveBeenLastCalledWith(
      'user-1',
      'c1',
      'remote-post',
    );
  });

  it('never schedules while Telegram has not confirmed the removal', async () => {
    const { run, calls } = setup({
      deletion: { failed: 1, results: [{ success: false, error: 'flood' }] },
    });
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
    });
    expect(calls).toEqual(['remote']);
  });

  it('skips the removal when an earlier run already freed the plan', async () => {
    const { run, calls } = setup({
      state: {
        status: 'DRAFT',
        claimType: null,
        revision: 8,
        placements: [],
        remotePostIds: [],
        cancelledPostIds: [],
        inFlightPostIds: [],
      },
    });
    await run();
    expect(calls).toEqual(['schedule']);
  });

  it('treats a local post that is already gone as removed', async () => {
    const { run, ports, calls } = setup();
    (ports.posts.deleteManagedPost as jest.Mock).mockRejectedValueOnce(
      new NotFoundException('gone'),
    );
    await run();
    expect(calls).toEqual(['remote', 'finish', 'schedule']);
  });

  it('removes a post from Telegram when it published after the first read', async () => {
    const { run, ports, calls } = setup();
    const first = await ports.store.cleanupState('ws-1', 'plan-1');
    (ports.store.cleanupState as jest.Mock)
      .mockResolvedValueOnce(first)
      .mockResolvedValue({
        ...first,
        remotePostIds: ['remote-post', 'local-post'],
      });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['remote', 'remote', 'finish', 'schedule']);
    expect(ports.posts.deleteManagedPost).not.toHaveBeenCalled();
    expect(
      ports.remoteDeletion.deletePublishedManagedPosts,
    ).toHaveBeenLastCalledWith({
      workspaceId: 'ws-1',
      managedPostIds: ['local-post'],
    });
  });

  it('stops when a post is being sent and its outcome is unknown', async () => {
    const { run, ports, calls } = setup();
    const first = await ports.store.cleanupState('ws-1', 'plan-1');
    (ports.store.cleanupState as jest.Mock)
      .mockResolvedValueOnce(first)
      .mockResolvedValue({ ...first, inFlightPostIds: ['local-post'] });
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'TELEGRAM_POST_SEND_UNCONFIRMED',
    });
    expect(ports.posts.deleteManagedPost).not.toHaveBeenCalled();
    expect(calls).not.toContain('finish');
  });

  it('stops, keeping the plan, when a post went live between the read and the delete', async () => {
    const { run, ports, calls } = setup();
    (ports.posts.deleteManagedPost as jest.Mock).mockRejectedValueOnce(
      new ConflictException('published'),
    );
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
    });
    expect(ports.posts.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'c2',
      'local-post',
      { onlyUnpublished: true },
    );
    expect(calls).not.toContain('finish');
  });

  // #287: the job named a failed cleanup instead of the unconfirmed send.
  it.each([
    'TELEGRAM_POST_SEND_UNCONFIRMED',
    'TELEGRAM_POST_SEND_CHECKS_STOPPED',
  ] as const)(
    'keeps a post whose send is not confirmed, and says so: %s',
    async (errorCode) => {
      const { run, ports, calls } = setup();
      (ports.posts.deleteManagedPost as jest.Mock).mockRejectedValueOnce(
        telegramPostsConflict(errorCode, 'kept'),
      );
      await expect(run()).resolves.toEqual({ status: 'FAILED', errorCode });
      expect(calls).toEqual(['remote']);
    },
  );

  it('stops without scheduling when the plan changed under the job', async () => {
    const { run, ports, calls } = setup();
    (ports.store.finishCleanup as jest.Mock).mockResolvedValueOnce(false);
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
    });
    expect(calls).not.toContain('schedule');
  });

  it('fails when the plan is gone', async () => {
    const { run, calls } = setup({ state: null });
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND',
    });
    expect(calls).toEqual([]);
  });

  it('stops before the next call when the job is stopped', async () => {
    const { run, calls } = setup();
    (context.checkpoint as jest.Mock).mockRejectedValueOnce(new Error('stop'));
    await expect(run()).rejects.toThrow('stop');
    expect(calls).toEqual([]);
  });
});

describe('a reschedule retry while a publication addition owns the plan', () => {
  it('leaves every linked post and the addition claim untouched', async () => {
    const { ports, calls, run } = setup();
    const state = await ports.store.cleanupState('ws-1', 'plan-1');
    (ports.store.cleanupState as jest.Mock).mockResolvedValue({
      ...state,
      claimType: 'ADDITION',
    });
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
    });
    expect(calls).toEqual([]);
  });
});

it('never removes linked posts belonging to a channel-only reschedule claim', async () => {
  const { ports, calls, run } = setup();
  const state = await ports.store.cleanupState('ws-1', 'plan-1');
  (ports.store.cleanupState as jest.Mock).mockResolvedValue({
    ...state,
    claimType: 'CHANNEL_RESCHEDULING',
  });
  await expect(run()).resolves.toMatchObject({ status: 'FAILED' });
  expect(calls).toEqual([]);
});
