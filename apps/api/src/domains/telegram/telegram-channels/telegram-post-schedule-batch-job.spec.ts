import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { BulkActionResultItem } from '@telegram-system/shared';
import { plainToInstance } from 'class-transformer';
import {
  at as day,
  setupBatchSchedule,
} from './__fixtures__/managed-post-batch-schedule.fixture';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { readChannelPostStates } from './telegram-channel-posts-job-state';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';
import { ScheduleManagedPostsBatchDto } from './dto';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import { TelegramPostScheduleBatchAdmissionService } from './telegram-post-schedule-batch-admission.service';
import {
  TelegramPostScheduleBatchJob,
  type ScheduleBatchPayload,
} from './telegram-post-schedule-batch-job';

const at = (hour: number) => new Date(Date.UTC(2100, 0, 1, hour)).toISOString();
const item = (postId: string, scheduledAt: string, previousAt?: string) => ({
  postId,
  scheduledAt,
  title: `Post ${postId}`,
  previousAt: previousAt ?? null,
});
type Row = {
  id: string;
  title: string;
  status: string;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  takenBack: boolean;
};
const row = (id: string, status = 'DRAFT', time?: string): Row => ({
  id,
  title: `Post ${id}`,
  status,
  // A published post keeps no scheduled time.
  scheduledAt: time && status !== 'PUBLISHED' ? new Date(time) : null,
  publishedAt: time && status === 'PUBLISHED' ? new Date(time) : null,
  takenBack: false,
});

/** `refused` posts get an answer of their own, `taken` times end the call. */
function setup(
  items: ScheduleBatchPayload['items'],
  rows: Row[],
  refused: string[] = [],
  taken: string[] = [],
) {
  const calls: string[][] = [];
  const bulk = {
    scheduleManagedPostsBatch: jest.fn(
      async (
        _user: string,
        _channel: string,
        dto: { items: { postId: string; scheduledAt: string }[] },
        onProgress: (item: BulkActionResultItem) => Promise<void>,
        beforePost: (postId: string) => Promise<boolean>,
      ) => {
        calls.push(dto.items.map(({ postId }) => postId));
        const busy = dto.items.filter((item) =>
          taken.includes(item.scheduledAt),
        );
        if (busy.length)
          throw new BadRequestException({
            code: 'TELEGRAM_POST_INVALID_SCHEDULE',
            message: 'Taken',
            details: { postIds: busy.map(({ postId }) => postId) },
          });
        for (const { postId, scheduledAt } of dto.items) {
          if (!(await beforePost(postId))) continue;
          const success = !refused.includes(postId);
          if (success)
            Object.assign(rows.find(({ id }) => id === postId)!, {
              status: 'SCHEDULED',
              scheduledAt: new Date(scheduledAt),
            });
          await onProgress({
            postId,
            index: 1,
            total: 1,
            action: success ? 'SCHEDULED' : 'FAILED',
            success,
            message: 'Post',
            ...(success ? {} : { error: 'No rights', errorCode: 'NO_RIGHTS' }),
          });
        }
      },
    ),
  };
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const progress = jest.fn().mockResolvedValue(undefined);
  const authorize = jest.fn().mockResolvedValue(undefined);
  const none = {} as never;
  const run = () =>
    new TelegramPostScheduleBatchJob(none, none, none).run(
      {
        job: {
          actorUserId: 'u1',
          subjectId: 'c1',
          payload: { askedAt: at(0), items },
        } as never,
        checkpoint,
        progress,
      },
      {
        bulk: bulk as never,
        authorize,
        posts: (ids) =>
          Promise.resolve(
            rows.filter(({ id }) => ids.includes(id)).map((r) => ({ ...r })),
          ),
      },
    );
  return { run, calls, checkpoint, progress, authorize };
}

describe('TelegramPostScheduleBatchJob', () => {
  it('schedules every post, one step each', async () => {
    const { run, calls, checkpoint, progress } = setup(
      [item('b', at(12)), item('a', at(10))],
      [row('a'), row('b')],
    );
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual([['a', 'b']]);
    expect(checkpoint).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith({
      phase: 'SCHEDULING',
      completed: 2,
    });
  });

  it('goes on after a restart with the posts that are left', async () => {
    const { run, calls, checkpoint, progress } = setup(
      [item('a', at(10)), item('b', at(11)), item('c', at(12), at(9))],
      [row('a'), row('b'), row('c', 'SCHEDULED', at(9))],
    );
    checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new WorkspaceJobStop('shutdown'));
    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls[1]).toEqual(['b', 'c']);
    expect(progress).toHaveBeenLastCalledWith(
      expect.objectContaining({ completed: 3 }),
    );
  });

  it('counts a post that went out at its time and asks nothing for it', async () => {
    const { run, calls } = setup(
      [item('a', '2020-01-01T10:00:00.000Z')],
      [row('a', 'PUBLISHED', '2020-01-01T10:04:00.000Z')],
    );
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual([]);
  });

  it('leaves alone what changed since the request and names each reason', async () => {
    const past = '2020-01-01T10:00:00.000Z';
    const { run, calls } = setup(
      [
        item('out', at(9)),
        item('moved', at(10), at(8)),
        item('late', past),
        item('gone', at(11)),
        item('ok', at(12)),
      ],
      [
        row('out', 'PUBLISHED', at(1)),
        row('moved', 'SCHEDULED', at(20)),
        row('late'),
        row('ok'),
      ],
    );
    const result = await run();
    expect(calls).toEqual([['ok']]);
    expect(result.status).toBe('PARTIAL');
    expect(
      Object.fromEntries(
        result.failures!.map((f) => [f.stepKey, [f.error.code, f.retryable]]),
      ),
    ).toEqual({
      out: ['TELEGRAM_POST_NOT_EDITABLE', false],
      moved: ['TELEGRAM_POST_CHANGED_DURING_SCHEDULING', false],
      late: ['TELEGRAM_POST_SCHEDULE_IN_PAST', false],
      gone: ['TELEGRAM_MANAGED_POST_NOT_FOUND', false],
    });
  });

  it('names a refused post by its title and schedules the others', async () => {
    const { run } = setup(
      [item('a', at(10)), item('b', at(11))],
      [row('a'), row('b')],
      ['a'],
    );
    await expect(run()).resolves.toEqual({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'a',
          title: 'Post a',
          channel: null,
          error: { code: 'NO_RIGHTS', message: 'No rights' },
          retryable: true,
        },
      ],
    });
  });

  it('does not let one taken time hold the other posts', async () => {
    const { run, calls } = setup(
      [item('a', at(10)), item('b', at(11))],
      [row('a'), row('b')],
      [],
      [at(10)],
    );
    const result = await run();
    expect(calls).toEqual([['a', 'b'], ['b'], ['a']]);
    expect(result).toMatchObject({
      status: 'PARTIAL',
      failures: [
        { stepKey: 'a', error: { code: 'TELEGRAM_POST_INVALID_SCHEDULE' } },
      ],
    });
  });

  it('takes a group larger than one batch in parts', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `p${i}`);
    const { run, calls } = setup(
      ids.map((id, i) =>
        item(id, new Date(Date.UTC(2100, 0, 1 + i)).toISOString()),
      ),
      ids.map((id) => row(id)),
    );
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls.map((batch) => batch.length)).toEqual([50, 1]);
  });

  it('ends without a change when the author lost the right', async () => {
    const { run, calls, authorize } = setup([item('a', at(10))], [row('a')]);
    authorize.mockRejectedValue(new ForbiddenException());
    await expect(run()).resolves.toMatchObject({ status: 'FAILED' });
    expect(calls).toEqual([]);
  });

  it('runs again when the database did not answer', async () => {
    const { run, authorize } = setup([item('a', at(10))], [row('a')]);
    authorize.mockRejectedValue(new Error('connection lost'));
    await expect(run()).rejects.toThrow('connection lost');
  });
});

/** The job over the real batch, publication and publisher services. */
describe('TelegramPostScheduleBatchJob with the real batch', () => {
  type Item = { postId: string; scheduledAt: string };
  type Schedule = Record<string, Date | null>;
  const ask = (postId: string, time: Date): Item => ({
    postId,
    scheduledAt: time.toISOString(),
  });

  /** `asked` is the schedule at the request, `now` what became of it since. */
  function real(
    asked: Schedule,
    now: Schedule = asked,
    takenBack = '',
    extra = 3,
  ) {
    const h = setupBatchSchedule(false, extra);
    const post = (id: string) => h.rows.find((r) => r.id === id)!;
    const plan = (id: string, scheduledAt: Date | null) =>
      Object.assign(post(id), {
        scheduledAt,
        status: scheduledAt ? 'SCHEDULED' : 'DRAFT',
      });
    for (const [id, time] of Object.entries(now)) plan(id, time);
    const none = {} as never;
    const run = (
      items: Item[],
      checkpoint: () => Promise<void> = () => Promise.resolve(),
    ) =>
      new TelegramPostScheduleBatchJob(none, none, none).run(
        {
          job: {
            actorUserId: 'user',
            subjectId: 'channel',
            payload: {
              askedAt: at(0),
              items: items.map((it) => ({
                ...it,
                title: it.postId,
                previousAt: asked[it.postId]?.toISOString() ?? null,
              })),
            },
          } as never,
          checkpoint,
          progress: () => Promise.resolve(),
        },
        {
          bulk: h.service,
          authorize: () => Promise.resolve(),
          posts: (ids) =>
            Promise.resolve(
              h.rows
                .filter(({ id }) => ids.includes(id))
                .map((r) => ({
                  ...r,
                  publishedAt: null,
                  takenBack: r.id === takenBack,
                })),
            ),
        },
      );
    return {
      run,
      plan,
      rows: h.rows,
      time: (id: string) => post(id).scheduledAt,
    };
  }
  const codes = (
    result: Awaited<ReturnType<TelegramPostScheduleBatchJob['run']>>,
  ) =>
    Object.fromEntries(
      (result.failures ?? []).map((f) => [f.stepKey, f.error.code]),
    );
  const CHANGED = 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING';
  const TAKEN = 'TELEGRAM_POST_INVALID_SCHEDULE';

  it('keeps the time a person gave a post while the batch was running', async () => {
    const h = real({ 'other-0': day(1), 'other-1': day(2) });
    let steps = 0;
    const result = await h.run(
      [ask('other-0', day(16)), ask('other-1', day(17))],
      () => {
        if (++steps === 2) h.plan('other-1', day(22));
        return Promise.resolve();
      },
    );
    expect([h.time('other-0'), h.time('other-1')]).toEqual([day(16), day(22)]);
    expect(codes(result)).toEqual({ 'other-1': CHANGED });
  });

  it('does not schedule again a post a person returned to drafts', async () => {
    const h = real(
      { 'other-0': day(1), 'other-1': null, 'other-2': null },
      { 'other-0': null, 'other-1': null, 'other-2': null },
      // This one got its time from the first run of the job.
      'other-1',
    );
    const result = await h.run([
      ask('other-0', day(16)),
      ask('other-1', day(17)),
      ask('other-2', day(18)),
    ]);
    expect([h.time('other-0'), h.time('other-1'), h.time('other-2')]).toEqual([
      null,
      null,
      day(18),
    ]);
    expect(codes(result)).toEqual({ 'other-0': CHANGED, 'other-1': CHANGED });
  });

  it("moves neighbours to each other's times although a third time is taken", async () => {
    const times = {
      target: day(4),
      source: day(5),
      'other-0': day(10),
      'other-1': day(11),
      'other-2': day(20),
    };
    const h = real(times);
    const result = await h.run([
      ask('other-0', day(11)),
      ask('other-1', day(12)),
      ask('target', day(20)),
    ]);
    expect([h.time('other-0'), h.time('other-1'), h.time('target')]).toEqual([
      day(11),
      day(12),
      day(4),
    ]);
    expect(codes(result)).toEqual({ target: TAKEN });
  });

  it('keeps the order of linked posts although a third time is taken', async () => {
    const h = real({
      target: day(10),
      source: day(11),
      'other-0': day(1),
      'other-1': day(20),
    });
    const result = await h.run([
      ask('target', day(12)),
      ask('source', day(13)),
      ask('other-0', day(20)),
    ]);
    expect([h.time('target'), h.time('source')]).toEqual([day(12), day(13)]);
    expect(codes(result)).toEqual({ 'other-0': TAKEN });
  });

  it('shifts a group larger than one batch by one place', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `other-${i}`);
    const place = (i: number) => new Date(Date.UTC(2100, 1, 1 + i, 10));
    const h = real(
      Object.fromEntries(ids.map((id, i) => [id, place(i)])),
      undefined,
      '',
      ids.length,
    );
    const result = await h.run(ids.map((id, i) => ask(id, place(i + 1))));
    // The last of the first batch waits until its time is free.
    expect(result).toEqual({ status: 'SUCCEEDED' });
    expect(ids.map(h.time)).toEqual(ids.map((_, i) => place(i + 1)));
  });

  it('moves a post whose link comes from the next part of a large group', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `other-${i}`);
    const place = (i: number, hour = 10) =>
      new Date(Date.UTC(2100, 1, 1 + i, hour));
    const h = real(
      Object.fromEntries(ids.map((id, i) => [id, place(i)])),
      undefined,
      '',
      ids.length,
    );
    h.rows.find(({ id }) => id === 'other-50')!.text = '[x](tg-post:other-49)';
    const result = await h.run(ids.map((id, i) => ask(id, place(i + 1, 12))));
    expect(result).toEqual({ status: 'SUCCEEDED' });
    expect(ids.map(h.time)).toEqual(ids.map((_, i) => place(i + 1, 12)));
  });

  it('holds a post back only while its neighbour keeps the time', async () => {
    const h = real({
      'other-0': day(10),
      'other-1': day(11),
      'other-2': day(20),
    });
    const result = await h.run([
      ask('other-0', day(11)),
      ask('other-1', day(20)),
    ]);
    // The neighbour could not leave 11:00, so nobody else gets it.
    expect([h.time('other-0'), h.time('other-1')]).toEqual([day(10), day(11)]);
    expect(codes(result)).toEqual({ 'other-0': TAKEN, 'other-1': TAKEN });
  });
});

describe('what the job reads about its posts', () => {
  it('knows a draft that was planned or out since the request', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'a', status: 'DRAFT', scheduledAt: null, publishedAt: null },
      { id: 'b', status: 'SCHEDULED', scheduledAt: day(1), publishedAt: null },
    ]);
    const copies = jest
      .fn()
      .mockResolvedValue([{ telegramManagedPostId: 'a' }]);
    const posts = await readChannelPostStates(
      {
        telegramManagedPost: { findMany },
        telegramManagedPostRevision: { findMany: copies },
      } as never,
      { workspaceId: 'w1', telegramChannelId: 'c1' },
      ['a', 'b'],
      day(0),
    );
    expect(posts.map(({ id, takenBack }) => [id, takenBack])).toEqual([
      ['a', true],
      ['b', false],
    ]);
    expect(copies).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          telegramManagedPostId: { in: ['a'] },
          workspaceId: 'w1',
          // One that went out by itself is not sent again either.
          status: { in: ['SCHEDULED', 'PUBLISHED'] },
          createdAt: { gte: day(0) },
        },
      }),
    );
  });
});

describe('a group returned to drafts after the job planned its post', () => {
  it('stays a draft when the job runs again', async () => {
    const h = setupBatchSchedule(false, 1);
    const post = h.rows.find(({ id }) => id === 'other-0')!;
    const copies: { telegramManagedPostId: string; status: string }[] = [];
    const prisma = {
      ...h.prisma,
      postGroup: {
        findFirst: () =>
          Promise.resolve({
            id: 'group',
            telegramChannelId: 'channel',
            posts: [{ ...post }],
          }),
      },
      telegramManagedPostRevision: {
        findMany: () =>
          Promise.resolve(copies.filter((c) => c.status === 'SCHEDULED')),
      },
      $transaction: (work: (tx: unknown) => unknown) =>
        Promise.resolve(work(prisma)),
    };
    const none = {} as never;
    await new TelegramManagedPostGroupBulkService(
      prisma as never,
      { workspace: () => Promise.resolve('workspace') } as never,
      { normalizePostGroupNumbering: () => Promise.resolve() } as never,
      { cancelScheduledManagedPost: () => Promise.resolve(undefined) } as never,
      {
        createManagedPostRevision: (
          _tx: unknown,
          { id, status }: { id: string; status: string },
        ) => {
          copies.push({ telegramManagedPostId: id, status });
          return Promise.resolve();
        },
      } as never,
    ).resetPostGroupToDrafts('user', 'group');
    expect(post.status).toBe('DRAFT');

    const job = new TelegramPostScheduleBatchJob(prisma as never, none, none);
    const channel = { workspaceId: 'workspace', telegramChannelId: 'channel' };
    const result = await job.run(
      {
        job: {
          actorUserId: 'user',
          subjectId: 'channel',
          payload: {
            askedAt: at(0),
            items: [
              {
                postId: 'other-0',
                title: 'Other',
                scheduledAt: day(16).toISOString(),
                previousAt: null,
              },
            ],
          },
        } as never,
        checkpoint: () => Promise.resolve(),
        progress: () => Promise.resolve(),
      },
      {
        bulk: h.service,
        authorize: () => Promise.resolve(),
        posts: (ids) =>
          readChannelPostStates(prisma as never, channel, ids, day(0)),
      },
    );
    expect(post.status).toBe('DRAFT');
    expect(result.failures?.map(({ error }) => error.code)).toEqual([
      'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
    ]);
  });
});

describe('TelegramPostScheduleBatchAdmissionService', () => {
  const make = (replay: unknown = null) => {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(replay),
      admit: jest.fn().mockResolvedValue({ job: { id: 'j1' } }),
    };
    const bulk = {
      checkScheduleBatch: jest.fn().mockResolvedValue({
        channel: { title: 'News' },
        postById: new Map([
          ['a', row('a')],
          ['b', row('b', 'SCHEDULED', at(8))],
        ]),
      }),
    };
    const groups = {
      planPostGroupSequence: jest.fn().mockResolvedValue({
        channel: { id: 'c7', title: 'Group channel' },
        posts: [
          {
            post: row('g'),
            scheduledAt: at(9),
            longTextMode: 'CAPTION_THEN_TEXT',
          },
        ],
      }),
    };
    const service = new TelegramPostScheduleBatchAdmissionService(
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1') } as never,
      bulk as never,
      groups as never,
      jobs as never,
    );
    const items = [
      { postId: 'a', scheduledAt: at(12) },
      { postId: 'b', scheduledAt: at(10) },
    ];
    return {
      service,
      jobs,
      bulk,
      admit: () => service.admit('u1', 'c1', { items }, 'key-12345'),
      admitSequence: () =>
        service.admitSequence(
          'u1',
          'g1',
          { startDate: '2100-01-01', time: '09:00', intervalDays: 1 },
          'key-12345',
        ),
    };
  };

  it('gives the job layer a fingerprint of the validated body', async () => {
    const { service, jobs } = make();
    const items = [
      { postId: 'a', scheduledAt: at(12) },
      { postId: 'b', scheduledAt: at(10) },
    ];
    // What the validation pipe hands to the controller.
    const body = plainToInstance(ScheduleManagedPostsBatchDto, { items });
    await service.admit('u1', 'c1', body, 'key-12345');

    const [[{ fingerprint }]] = jobs.findReplay.mock.calls as [
      [{ fingerprint: unknown }],
    ];
    expect(stableJson(fingerprint)).toBe(
      stableJson({ channelId: 'c1', items }),
    );
  });

  it('keeps the times of the posts and takes the nearest as the deadline', async () => {
    const { admit, jobs } = make();
    await admit();
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'posts.schedule_batch',
        subject: { type: 'TELEGRAM_CHANNEL', id: 'c1', title: 'News' },
        payload: {
          askedAt: expect.any(String) as string,
          items: [
            item('a', at(12)),
            { ...item('b', at(10)), previousAt: at(8) },
          ],
        },
        total: 2,
        deadlineAt: new Date(at(10)),
      }),
    );
  });

  it('hands the planned times of a group to the same job', async () => {
    const { admitSequence, jobs } = make();
    await admitSequence();
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'posts.schedule_batch',
        subject: { type: 'TELEGRAM_CHANNEL', id: 'c7', title: 'Group channel' },
        payload: {
          askedAt: expect.any(String) as string,
          items: [{ ...item('g', at(9)), longTextMode: 'CAPTION_THEN_TEXT' }],
        },
        total: 1,
      }),
    );
  });

  it('answers a repeat with the first job, before any check', async () => {
    const replay = { job: { id: 'j0' }, replayed: true };
    const { admit, bulk, jobs } = make(replay);
    await expect(admit()).resolves.toBe(replay);
    expect(bulk.checkScheduleBatch).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
