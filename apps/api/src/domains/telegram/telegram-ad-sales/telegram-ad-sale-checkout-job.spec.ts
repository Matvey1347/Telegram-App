import { ConflictException, NotFoundException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramAdSaleCheckoutJob } from './telegram-ad-sale-checkout-job';

const NOW = new Date('2026-12-24T12:00:00Z');
const at = (minutes: number) =>
  new Date(NOW.getTime() + minutes * 60_000).toISOString();

type Placement = {
  id: string;
  telegramChannelId: string;
  scheduledAt: string;
  status: string;
  managedPostId: string | null;
  managedPost: { status: string } | null;
};

const placement = (
  id: string,
  changes: Partial<Placement> = {},
): Placement => ({
  id,
  telegramChannelId: `c-${id}`,
  scheduledAt: at(60),
  status: 'RESERVED',
  managedPostId: null,
  managedPost: null,
  ...changes,
});

/** A sale that the fake service changes the way the real one does. */
function setup(
  placements: Placement[],
  admittedMinutesAgo = 0,
  draft: object = {},
) {
  const calls: string[] = [];
  const find = (id: string) => placements.find((item) => item.id === id)!;
  const sales = {
    getSale: jest.fn(() => Promise.resolve({ id: 's1', placements })),
    createManagedPostFromPlacement: jest.fn(
      (_user: string, _sale: string, id: string) => {
        calls.push(`post ${id}`);
        Object.assign(find(id), {
          managedPostId: `m-${id}`,
          managedPost: { status: 'DRAFT' },
        });
        return Promise.resolve({});
      },
    ),
    scheduleSale: jest.fn(
      (
        _user: string,
        _sale: string,
        dto: { placements: { placementId: string }[] },
      ) => {
        const id = dto.placements[0].placementId;
        calls.push(`schedule ${id}`);
        find(id).status = 'SCHEDULED';
        return Promise.resolve({
          results: [{ placementId: id, success: true }] as {
            placementId: string;
            success: boolean;
            error?: string;
          }[],
        });
      },
    ),
  };
  const channels = (ids: string[]) =>
    Promise.resolve(ids.map((id) => ({ id, title: `Channel ${id}` })));
  const job = new TelegramAdSaleCheckoutJob(
    {} as never,
    {} as never,
    {} as never,
  );
  const progress = jest.fn().mockResolvedValue(undefined);
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const run = () =>
    job.run(
      {
        job: {
          actorUserId: 'u1',
          subjectId: 's1',
          payload: {
            admittedAt: at(-admittedMinutesAgo),
            drafts: Object.fromEntries(
              placements.map(({ id }) => [id, { text: id, ...draft }]),
            ),
          },
        } as never,
        checkpoint,
        progress,
      },
      { sales: sales as never, channels },
    );
  return { run, calls, sales, progress, checkpoint };
}

describe('TelegramAdSaleCheckoutJob', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('makes and schedules one post at a time, the nearest first', async () => {
    const { run, calls, progress, checkpoint } = setup([
      placement('later', { scheduledAt: at(120) }),
      placement('soon', { scheduledAt: at(10) }),
    ]);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual([
      'post soon',
      'schedule soon',
      'post later',
      'schedule later',
    ]);
    expect(checkpoint).toHaveBeenCalledTimes(4);
    expect(progress).toHaveBeenLastCalledWith({
      phase: 'SCHEDULING',
      completed: 4,
      failed: 0,
    });
  });

  it('gives the post the media and buttons that were chosen', async () => {
    const draft = {
      mediaItems: [{ kind: 'PHOTO', url: 'https://cdn.test/first.jpg' }],
      buttonRows: [[{ text: 'Join', url: 'https://example.com/course' }]],
    };
    const { run, sales } = setup([placement('p1')], 0, draft);

    await run();

    expect(sales.createManagedPostFromPlacement).toHaveBeenCalledWith(
      'u1',
      's1',
      'p1',
      { text: 'p1', ...draft },
    );
  });

  it('skips what an earlier run already did', async () => {
    const { run, calls } = setup([
      placement('done', {
        managedPostId: 'm1',
        status: 'SCHEDULED',
        managedPost: { status: 'SCHEDULED' },
      }),
      placement('drafted', {
        managedPostId: 'm2',
        managedPost: { status: 'DRAFT' },
      }),
    ]);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual(['schedule drafted']);
  });

  // Review of #2862: a retry made a second draft for a scheduled placement.
  it('makes no post for a scheduled placement that was untied from its own', async () => {
    const { run, calls, progress } = setup([
      placement('untied', { status: 'SCHEDULED' }),
    ]);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual([]);
    expect(progress).toHaveBeenLastCalledWith(
      expect.objectContaining({ completed: 2, failed: 0 }),
    );
  });

  it('goes on to schedule a post another request has just made', async () => {
    const placements = [placement('p1')];
    const { run, sales, calls } = setup(placements);
    sales.createManagedPostFromPlacement.mockImplementation(() => {
      Object.assign(placements[0], {
        managedPostId: 'm1',
        managedPost: { status: 'DRAFT' },
      });
      return Promise.reject(new ConflictException('already has a post'));
    });

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['schedule p1']);
  });

  it('reports the failed channel and finishes the others', async () => {
    const { run, sales } = setup([
      placement('bad', { scheduledAt: at(10) }),
      placement('good'),
    ]);
    sales.scheduleSale.mockResolvedValueOnce({
      results: [
        { placementId: 'bad', success: false, error: 'No rights to post' },
      ],
    });

    await expect(run()).resolves.toEqual({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'bad:schedule',
          channel: {
            id: 'c-bad',
            title: 'Channel c-bad',
            avatarPresentation: null,
          },
          error: {
            code: 'AD_SALE_CHECKOUT_SCHEDULE_FAILED',
            message: 'No rights to post',
          },
          retryable: true,
        },
      ],
    });
  });

  it.each([
    ['was cancelled', { status: 'CANCELLED' }, 'PLACEMENT_GONE', 'FAILED'],
    [
      'has a post whose sending failed or is unknown',
      { managedPostId: 'm1', managedPost: { status: 'FAILED' } },
      'NEEDS_CHECK',
      // The post itself is there, so its step is done.
      'PARTIAL',
    ],
  ])(
    'sends nothing for a place that %s',
    async (_name, changes, code, status) => {
      const { run, calls } = setup([placement('p1', changes)]);

      await expect(run()).resolves.toMatchObject({
        status,
        failures: [
          { error: { code: `AD_SALE_CHECKOUT_${code}` }, retryable: false },
        ],
      });
      expect(calls).toEqual([]);
    },
  );

  // A time already past at the request is sent at once, as the stream did;
  // no run later than 15 minutes after that sends it.
  it.each([
    ['a time past at the request, run at once', -600, 0, true],
    ['a time missed by a few minutes', -10, 30, true],
    ['a time missed while the job waited', -30, 60, false],
    ['a retry hours after the request', -600, 120, false],
  ])('on %s publishes: %s', async (_name, minutes, ago, sent) => {
    const { run, calls } = setup(
      [placement('p1', { scheduledAt: at(minutes) })],
      ago,
    );

    const result = await run();

    expect(calls.includes('schedule p1')).toBe(sent);
    expect(result.status).toBe(sent ? 'SUCCEEDED' : 'PARTIAL');
    if (!sent) {
      expect(result.failures?.[0].error.code).toBe(
        'AD_SALE_CHECKOUT_TIME_PASSED',
      );
    }
  });

  // Each checkpoint is where a killed process or a lost lease leaves the job.
  it.each([1, 2, 3, 4])(
    'resumed after a stop before call %i, makes each call once',
    async (stopAt) => {
      const { run, checkpoint, calls } = setup([
        placement('a', { scheduledAt: at(10) }),
        placement('b'),
      ]);
      for (let index = 1; index < stopAt; index += 1) {
        checkpoint.mockResolvedValueOnce(undefined);
      }
      checkpoint.mockRejectedValueOnce(new WorkspaceJobStop('lease'));
      await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);

      await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

      expect(calls).toEqual(['post a', 'schedule a', 'post b', 'schedule b']);
    },
  );

  it.each(['post', 'schedule'])(
    'resumed after a stop right after the %s call, does not repeat it',
    async (step) => {
      const { run, progress, calls } = setup([placement('p1')]);
      // The call took effect, then the process died before reporting it.
      progress.mockImplementation(({ phase }) =>
        phase === (step === 'post' ? 'CREATING_POSTS' : 'SCHEDULING')
          ? Promise.reject(new Error('killed'))
          : Promise.resolve(),
      );
      await expect(run()).rejects.toThrow('killed');
      progress.mockResolvedValue(undefined);

      await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

      expect(calls).toEqual(['post p1', 'schedule p1']);
    },
  );

  it('stops before the next call when the job is cancelled', async () => {
    const { run, checkpoint, calls } = setup([placement('p1')]);
    checkpoint.mockResolvedValueOnce(undefined);
    checkpoint.mockRejectedValueOnce(new WorkspaceJobStop('cancel'));

    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);
    expect(calls).toEqual(['post p1']);
  });

  it('sends nothing for a placement cancelled while its post was waiting', async () => {
    const { run, checkpoint, sales } = setup([
      placement('p1', {
        scheduledAt: at(-5),
        managedPostId: 'm-p1',
        managedPost: { status: 'DRAFT' },
      }),
    ]);
    const { placements } = await sales.getSale();
    // Cancelled by somebody else after the job had read the sale.
    checkpoint.mockImplementation(() => {
      sales.getSale.mockResolvedValue({
        id: 's1',
        placements: [{ ...placements[0], status: 'CANCELLED' }],
      });
      return Promise.resolve();
    });

    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'p1:schedule',
          error: { code: 'AD_SALE_CHECKOUT_PLACEMENT_GONE' },
        },
      ],
    });
    expect(sales.scheduleSale).not.toHaveBeenCalled();
  });

  it('fails as a whole when the sale is gone', async () => {
    const { run, sales } = setup([placement('p1')]);
    sales.getSale.mockRejectedValue(new NotFoundException());

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'AD_SALE_CHECKOUT_FAILED',
    });
  });

  describe('the kept result', () => {
    const saved = [
      { id: 'done', status: 'SCHEDULED', managedPostId: 'm1' },
      { id: 'refused', status: 'RESERVED', managedPostId: null },
      { id: 'unsure', status: 'RESERVED', managedPostId: 'm2' },
    ];
    const failure = (stepKey: string, code: string) => ({
      stepKey,
      channel: null,
      error: { code: `AD_SALE_CHECKOUT_${code}`, message: '' },
      retryable: false,
    });
    const result = (
      failures: ReturnType<typeof failure>[] | null,
      rows: object[] = saved,
    ) => {
      const findMany = jest.fn().mockResolvedValue(rows);
      const job = new TelegramAdSaleCheckoutJob(
        { telegramAdSalePlacement: { findMany } } as never,
        {} as never,
        {} as never,
      );
      return job.result(
        {
          workspaceId: 'w1',
          subjectId: 's1',
          payload: { drafts: { done: {}, refused: {}, unsure: {}, gone: {} } },
        },
        failures,
      );
    };

    it('takes what is done from the records and the rest from the failures', async () => {
      await expect(
        result([
          failure('refused:post', 'POST_FAILED'),
          failure('unsure:schedule', 'NEEDS_CHECK'),
        ]),
      ).resolves.toEqual({
        done: { post: 'DONE', schedule: 'DONE' },
        refused: { post: 'FAILED', schedule: 'NOT_STARTED' },
        // Its sending journal decides, not this checkout.
        unsure: { post: 'DONE', schedule: 'UNKNOWN' },
        gone: { post: 'UNKNOWN', schedule: 'UNKNOWN' },
      });
    });

    // A late post is sent at once, and the answer of Telegram may be lost.
    it.each([
      ['DRAFT', 'FAILED'],
      ['SCHEDULED', 'FAILED'],
      ['PUBLISHING', 'UNKNOWN'],
      ['FAILED', 'UNKNOWN'],
    ])(
      'calls the sending of a post left as %s %s after an error',
      async (status, schedule) => {
        const rows = [{ ...saved[2], managedPost: { status } }];
        await expect(
          result([failure('unsure:schedule', 'SCHEDULE_FAILED')], rows),
        ).resolves.toMatchObject({ unsure: { post: 'DONE', schedule } });
      },
    );

    it('calls nothing failed or unstarted after a cancel or a crash', async () => {
      await expect(result(null)).resolves.toEqual({
        done: { post: 'DONE', schedule: 'DONE' },
        refused: { post: 'UNKNOWN', schedule: 'UNKNOWN' },
        unsure: { post: 'DONE', schedule: 'UNKNOWN' },
        gone: { post: 'UNKNOWN', schedule: 'UNKNOWN' },
      });
    });
  });
});
