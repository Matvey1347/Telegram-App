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
function setup(placements: Placement[], attemptCount = 1) {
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
          attemptCount,
          payload: {
            drafts: Object.fromEntries(
              placements.map(({ id }) => [id, { text: id }]),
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

  it('skips what an earlier run already did', async () => {
    const { run, calls } = setup(
      [
        placement('done', {
          managedPostId: 'm1',
          status: 'SCHEDULED',
          managedPost: { status: 'SCHEDULED' },
        }),
        placement('drafted', {
          managedPostId: 'm2',
          managedPost: { status: 'DRAFT' },
        }),
      ],
      2,
    );

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual(['schedule drafted']);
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

  // The first run follows the click, as the stream did: a passed time is sent.
  it.each([
    ['the first run, long after the time', -600, 1, true],
    ['a later run, just after the time', -10, 2, true],
    ['a later run, long after the time', -30, 2, false],
  ])('on %s publishes: %s', async (_name, minutes, attempt, sent) => {
    const { run, calls } = setup(
      [placement('p1', { scheduledAt: at(minutes) })],
      attempt,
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

  it('stops before the next call when the job is cancelled', async () => {
    const { run, checkpoint, calls } = setup([placement('p1')]);
    checkpoint.mockResolvedValueOnce(undefined);
    checkpoint.mockRejectedValueOnce(new WorkspaceJobStop('cancel'));

    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);
    expect(calls).toEqual(['post p1']);
  });

  it('fails as a whole when the sale is gone', async () => {
    const { run, sales } = setup([placement('p1')]);
    sales.getSale.mockRejectedValue(new NotFoundException());

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'AD_SALE_CHECKOUT_FAILED',
    });
  });
});
