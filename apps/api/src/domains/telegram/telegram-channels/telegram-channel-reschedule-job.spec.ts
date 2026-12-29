import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { RescheduleChannelScheduledPostProgress } from '@telegram-system/shared';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelRescheduleAdmissionService } from './telegram-channel-reschedule-admission.service';
import { TelegramChannelRescheduleJob } from './telegram-channel-reschedule-job';

type Row = {
  id: string;
  status: string;
  telegramScheduledMessageIds: string[];
};
type Stage = RescheduleChannelScheduledPostProgress['stage'];
const row = (id: string, status = 'SCHEDULED', ids = [`old-${id}`]): Row => ({
  id,
  status,
  telegramScheduledMessageIds: ids,
});

/** Each post gets a new place in the queue unless `stages` says otherwise. */
function setup(ids: string[], rows: Row[], stages: Record<string, Stage> = {}) {
  const calls: string[][] = [];
  const rescheduler = {
    rescheduleChannelScheduledPosts: jest.fn(
      async (
        _user: string,
        _channel: string,
        onProgress: (item: RescheduleChannelScheduledPostProgress) => void,
        postIds: string[],
        beforePost: () => Promise<void>,
      ) => {
        calls.push(postIds);
        onProgress({ stage: 'LOADING_TELEGRAM_SCHEDULE' });
        for (const postId of postIds) {
          await beforePost();
          onProgress({ postId, stage: 'RECONCILING_TELEGRAM' });
          const stage = stages[postId] ?? 'RESCHEDULED';
          if (stage === 'RESCHEDULED')
            rows.find(({ id }) => id === postId)!.telegramScheduledMessageIds =
              [`new-${postId}`];
          onProgress({ postId, stage, message: `${stage} ${postId}` });
        }
      },
    ),
  };
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const progress = jest.fn().mockResolvedValue(undefined);
  const authorize = jest.fn().mockResolvedValue(undefined);
  const none = {} as never;
  const run = () =>
    new TelegramChannelRescheduleJob(none, none, none).run(
      {
        job: {
          actorUserId: 'u1',
          subjectId: 'c1',
          payload: {
            posts: ids.map((id) => ({
              id,
              title: `Post ${id}`,
              remoteIds: [`old-${id}`],
            })),
          },
        } as never,
        checkpoint,
        progress,
      },
      {
        rescheduler: rescheduler as never,
        authorize,
        posts: (asked) =>
          Promise.resolve(
            rows.filter(({ id }) => asked.includes(id)).map((r) => ({ ...r })),
          ),
      },
    );
  const completed = () =>
    progress.mock.calls.map(([update]) => (update as never)['completed']);
  return {
    run,
    calls,
    checkpoint,
    progress,
    authorize,
    completed,
    rescheduler,
  };
}

describe('TelegramChannelRescheduleJob', () => {
  it('takes every post, one step each', async () => {
    const { run, calls, checkpoint, completed } = setup(
      ['a', 'b'],
      [row('a'), row('b')],
      { b: 'LOCAL_SCHEDULE_PRESERVED' },
    );
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual([['a', 'b']]);
    expect(checkpoint).toHaveBeenCalledTimes(2);
    expect(completed()).toEqual([0, 0, 1, 2]);
  });

  it('does not put a post into the queue twice after a restart', async () => {
    const { run, calls, checkpoint, completed } = setup(
      ['a', 'b'],
      [row('a'), row('b')],
    );
    checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new WorkspaceJobStop('shutdown'));
    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual([['a', 'b'], ['b']]);
    expect(completed().at(-1)).toBe(2);
  });

  it('names the posts that failed and those that lost their time', async () => {
    const { run, completed } = setup(
      ['a', 'b', 'c'],
      [row('a'), row('b'), row('c')],
      { b: 'FAILED', c: 'DRAFTED' },
    );
    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'b',
          title: 'Post b',
          error: {
            code: 'TELEGRAM_POST_RESCHEDULE_FAILED',
            message: 'FAILED b',
          },
          retryable: true,
        },
        {
          stepKey: 'c',
          error: { code: 'TELEGRAM_POST_RETURNED_TO_DRAFT' },
          retryable: false,
        },
      ],
    });
    expect(completed().at(-1)).toBe(1);
  });

  it('counts a post whose clean-up failed only as a failure', async () => {
    const { run, rescheduler, completed } = setup(['a', 'b'], [row('a')]);
    rescheduler.rescheduleChannelScheduledPosts.mockImplementationOnce(
      (_user, _channel, onProgress) => {
        onProgress({ postId: 'a', stage: 'RESCHEDULED' });
        onProgress({ postId: 'a', stage: 'FAILED', message: 'claim' });
        onProgress({ postId: 'b', stage: 'RESCHEDULED' });
        return Promise.resolve();
      },
    );
    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [{ stepKey: 'a' }],
    });
    expect(completed().at(-1)).toBe(1);
  });

  it('reads the Telegram queue once for a hundred posts', async () => {
    const ids = Array.from({ length: 101 }, (_, index) => `p${index}`);
    const { run, calls } = setup(
      ids,
      ids.map((id) => row(id)),
    );
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls.map((call) => call.length)).toEqual([100, 1]);
  });

  it('ends without a step when the right was taken away', async () => {
    const { run, authorize, calls } = setup(['a'], [row('a')]);
    authorize.mockRejectedValue(new ForbiddenException({ code: 'NO_RIGHT' }));
    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'NO_RIGHT',
    });
    expect(calls).toEqual([]);
  });

  it('runs again when the database is lost', async () => {
    const { run, rescheduler } = setup(['a'], [row('a')]);
    rescheduler.rescheduleChannelScheduledPosts.mockRejectedValue(
      new Error('connection lost'),
    );
    await expect(run()).rejects.toThrow('connection lost');
  });
});

describe('TelegramChannelRescheduleAdmissionService', () => {
  const posts = [
    { id: 'p1', title: 'One', telegramScheduledMessageIds: ['7'] },
    { id: 'p2', title: 'Two', telegramScheduledMessageIds: [] },
  ];
  function admission(plan = posts, replay: unknown = null) {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(replay),
      admit: jest.fn().mockResolvedValue({ replayed: false }),
    };
    const rescheduler = {
      planChannelReschedule: jest.fn().mockResolvedValue({
        channel: { id: 'c1', title: 'News' },
        posts: plan,
      }),
    };
    const service = new TelegramChannelRescheduleAdmissionService(
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
      } as never,
      rescheduler as never,
      jobs as never,
    );
    return { service, jobs, rescheduler };
  }

  it('keeps the place of every post in the queue at the time of the request', async () => {
    const { service, jobs } = admission();
    await service.admit('u1', 'c1', 'key-12345');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        kind: 'posts.reschedule_channel',
        idempotencyKey: 'key-12345',
        subject: { type: 'TELEGRAM_CHANNEL', id: 'c1', title: 'News' },
        total: 2,
        payload: {
          posts: [
            { id: 'p1', title: 'One', remoteIds: ['7'] },
            { id: 'p2', title: 'Two', remoteIds: [] },
          ],
        },
      }),
    );
  });

  it('answers a repeated request with its job and plans nothing', async () => {
    const replay = { replayed: true };
    const { service, jobs, rescheduler } = admission(posts, replay);
    await expect(service.admit('u1', 'c1', 'key-12345')).resolves.toBe(replay);
    expect(rescheduler.planChannelReschedule).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses a channel without scheduled posts or of another workspace', async () => {
    const { service, jobs, rescheduler } = admission([]);
    await expect(service.admit('u1', 'c1', 'key')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    rescheduler.planChannelReschedule.mockRejectedValue(
      new NotFoundException(),
    );
    await expect(service.admit('u1', 'c2', 'key')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
