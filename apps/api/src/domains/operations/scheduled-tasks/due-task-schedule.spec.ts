/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { DueTaskSchedule, isPublicationDueKey } from './due-task-schedule';

const now = new Date('2026-08-18T08:00:00.000Z');

function setup() {
  const prisma = {
    telegramManagedPost: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramAdSalePlacement: { findFirst: jest.fn().mockResolvedValue(null) },
    scheduledTaskConfig: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(),
  };
  // Maintenance deadlines resolve inside one bounded transaction.
  prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
    work(prisma),
  );
  return { schedule: new DueTaskSchedule(prisma as never), prisma };
}

describe('DueTaskSchedule', () => {
  beforeAll(() => jest.useFakeTimers());
  beforeEach(() => jest.setSystemTime(now));
  afterAll(() => jest.useRealTimers());

  it('wakes reconciliation at the planned read-back of a move request', async () => {
    const { schedule, prisma } = setup();
    const planned = new Date(now.getTime() + 90_000);
    prisma.telegramManagedPost.findFirst.mockImplementation(
      (query: { where: { scheduleCheckAt?: unknown } }) =>
        Promise.resolve(
          query.where.scheduleCheckAt ? { scheduleCheckAt: planned } : null,
        ),
    );

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toEqual(planned);
    // A failed or being-sent post is looked at again in case it returns.
    type Query = { where: { scheduleCheckAt?: unknown } };
    const calls = prisma.telegramManagedPost.findFirst.mock.calls as [Query][];
    const query = calls.find(([q]) => q.where.scheduleCheckAt)?.[0];
    expect(query?.where).toEqual({
      status: { in: ['SCHEDULED', 'PUBLISHING', 'FAILED'] },
      scheduleTargetAt: { not: null },
      scheduleCheckAt: { not: null },
    });
  });

  it('backs off repeated no-progress work instead of returning zero delay', () => {
    const { schedule } = setup();
    const staleDue = new Date(now.getTime() - 60_000);

    expect(schedule.guardNoProgress('task', staleDue, false)).toEqual(staleDue);
    expect(schedule.guardNoProgress('task', staleDue, true)).toEqual(
      new Date(now.getTime() + 5_000),
    );
    expect(schedule.guardNoProgress('task', staleDue, true)).toEqual(
      new Date(now.getTime() + 10_000),
    );
  });

  it('does not restore a terminal reconciliation occurrence on repeat notifications', () => {
    const { schedule } = setup();
    const key = 'telegram.managed_posts.reconcile_due';
    const alreadyCompleted = new Date(now.getTime() - 86_400_000);
    // Bootstrap must create a distinct occurrence even if the domain due
    // timestamp still matches an existing terminal ScheduledTaskRun.
    expect(schedule.guardNoProgress(key, alreadyCompleted, false)).toEqual(now);
    const retry = schedule.guardNoProgress(key, alreadyCompleted, true);
    expect(retry).toEqual(new Date(now.getTime() + 5_000));
    jest.setSystemTime(new Date(now.getTime() + 1_000));
    expect(schedule.guardNoProgress(key, alreadyCompleted, false)).toEqual(
      retry,
    );
    jest.setSystemTime(new Date(now.getTime() + 5_000));
    expect(schedule.guardNoProgress(key, alreadyCompleted, false)).toEqual(
      retry,
    );
    expect(schedule.guardNoProgress(key, alreadyCompleted, true)).toEqual(
      new Date(now.getTime() + 15_000),
    );
    const changedCandidate = new Date(now.getTime() - 60_000);
    expect(schedule.guardNoProgress(key, changedCandidate, false)).toEqual(
      new Date(now.getTime() + 5_000),
    );
  });

  it('delegates mutual-promotion due time to the domain lifecycle resolver', async () => {
    const { prisma } = setup();
    const dueAt = new Date(now.getTime() + 60_000);
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(dueAt) };
    const schedule = new DueTaskSchedule(prisma as never, resolver);

    await expect(
      schedule.nextDueAt('mutual_promotion.lifecycle'),
    ).resolves.toEqual(dueAt);
    expect(resolver.nextDueAt).toHaveBeenCalledWith(
      'mutual_promotion.lifecycle',
    );
    expect(prisma.telegramManagedPost.findFirst).not.toHaveBeenCalled();
  });

  it('uses a short fixed continuation while a same-time folder batch drains', () => {
    const { schedule } = setup();
    const staleDue = new Date(now.getTime() - 60_000);

    expect(
      schedule.guardNoProgress('mutual_promotion.lifecycle', staleDue, true),
    ).toEqual(new Date(now.getTime() + 5_000));
    expect(
      schedule.guardNoProgress('mutual_promotion.lifecycle', staleDue, true),
    ).toEqual(new Date(now.getTime() + 5_000));
  });

  it('does not resolve or restore stale due work while its occurrence is claimed', async () => {
    const { prisma } = setup();
    const staleDue = new Date(now.getTime() - 60_000);
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(staleDue) };
    const schedule = new DueTaskSchedule(prisma as never, resolver);
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([
      {
        id: 'config',
        updatedAt: new Date(now.getTime() - 60_000),
        nextScheduledRunAt: staleDue,
        scheduledClaimOwner: 'running-worker',
        scheduledClaimExpiresAt: new Date(now.getTime() + 10 * 60_000),
      },
    ]);

    await schedule.refresh('mutual_promotion.lifecycle');

    expect(resolver.nextDueAt).not.toHaveBeenCalled();
    expect(prisma.scheduledTaskConfig.updateMany).not.toHaveBeenCalled();
  });

  it('persists the newly resolved nearest due time after an occurrence advances', async () => {
    const { prisma } = setup();
    const nextDueAt = new Date(now.getTime() + 60_000);
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(nextDueAt) };
    const schedule = new DueTaskSchedule(prisma as never, resolver);
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([
      {
        id: 'config',
        updatedAt: new Date(now.getTime() - 60_000),
        nextScheduledRunAt: null,
        scheduledClaimOwner: null,
        scheduledClaimExpiresAt: null,
      },
    ]);

    await schedule.refresh('mutual_promotion.lifecycle', true);

    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ nextScheduledRunAt: nextDueAt }),
      }),
    );
  });

  it('re-resolves domain work after losing the schedule compare-and-set', async () => {
    const { prisma } = setup();
    const dueAt = new Date(now.getTime() + 60_000);
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(dueAt) };
    const schedule = new DueTaskSchedule(prisma as never, resolver);
    const config = {
      id: 'config',
      updatedAt: new Date(now.getTime() - 60_000),
      nextScheduledRunAt: null,
      scheduledClaimOwner: null,
      scheduledClaimExpiresAt: null,
    };
    prisma.scheduledTaskConfig.findMany
      .mockResolvedValueOnce([config])
      .mockResolvedValueOnce([{ ...config, updatedAt: now }]);
    prisma.scheduledTaskConfig.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    await schedule.refresh('telegram.managed_posts.reconcile_due');

    expect(resolver.nextDueAt).toHaveBeenCalledTimes(2);
    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ updatedAt: now }),
        data: expect.objectContaining({ nextScheduledRunAt: dueAt }),
      }),
    );
  });

  it('does not overwrite a claim acquired after a failed compare-and-set', async () => {
    const { prisma } = setup();
    const dueAt = new Date(now.getTime() + 60_000);
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(dueAt) };
    const schedule = new DueTaskSchedule(prisma as never, resolver);
    const config = {
      id: 'config',
      updatedAt: new Date(now.getTime() - 60_000),
      nextScheduledRunAt: null,
      scheduledClaimOwner: null,
      scheduledClaimExpiresAt: null,
    };
    prisma.scheduledTaskConfig.findMany
      .mockResolvedValueOnce([config])
      .mockResolvedValueOnce([
        {
          ...config,
          updatedAt: now,
          scheduledClaimOwner: 'new-owner',
          scheduledClaimExpiresAt: new Date(now.getTime() + 60_000),
        },
      ]);
    prisma.scheduledTaskConfig.updateMany.mockResolvedValue({ count: 0 });

    await schedule.refresh('telegram.managed_posts.reconcile_due');

    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledTimes(1);
    expect(resolver.nextDueAt).toHaveBeenCalledTimes(1);
  });

  it('surfaces repeated compare-and-set loss for failure-only recovery', async () => {
    const { prisma } = setup();
    const dueAt = new Date(now.getTime() + 60_000);
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(dueAt) };
    const schedule = new DueTaskSchedule(prisma as never, resolver);
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([
      {
        id: 'config',
        updatedAt: now,
        nextScheduledRunAt: null,
        scheduledClaimOwner: null,
        scheduledClaimExpiresAt: null,
      },
    ]);
    prisma.scheduledTaskConfig.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      schedule.refresh('telegram.managed_posts.reconcile_due'),
    ).rejects.toThrow('Due task schedule changed during refresh');
    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledTimes(2);
  });

  it('backs off the first attempted stale occurrence immediately', () => {
    const { schedule } = setup();
    const staleDue = new Date(now.getTime() - 60_000);

    expect(schedule.guardNoProgress('task', staleDue, true)).toEqual(
      new Date(now.getTime() + 5_000),
    );
    expect(schedule.guardNoProgress('task', staleDue, true)).toEqual(
      new Date(now.getTime() + 10_000),
    );
  });

  it('clears no-progress protection after the due row makes progress', () => {
    const { schedule } = setup();
    const staleDue = new Date(now.getTime() - 60_000);

    expect(schedule.guardNoProgress('task', staleDue, true)).toEqual(
      new Date(now.getTime() + 5_000),
    );
    expect(schedule.guardNoProgress('task', null, true)).toBeNull();
    expect(
      schedule.guardNoProgress('task', new Date(now.getTime() + 60_000), false),
    ).toEqual(new Date(now.getTime() + 60_000));
  });

  it('changes managed-post due time after the eligible row makes progress', async () => {
    const { schedule, prisma } = setup();
    const rawDue = new Date(now.getTime() - 60_000);
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce({
        scheduledAt: rawDue,
        telegramIdLastCheckedAt: null,
        updatedAt: rawDue,
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toEqual(rawDue);

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toBeNull();
  });

  it('uses the managed-post identity retry timestamp after a failed check', async () => {
    const { schedule, prisma } = setup();
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        scheduledAt: new Date(now.getTime() - 60_000),
        telegramIdLastCheckedAt: now,
        telegramIdVerificationStatus: 'UNVERIFIED',
      });

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toEqual(new Date(now.getTime() + 45_000));
  });

  it('uses the slower retry timestamp for failed dependent repair after identity confirmation', async () => {
    const { schedule, prisma } = setup();
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        scheduledAt: null,
        telegramIdLastCheckedAt: now,
        telegramIdVerificationStatus: 'UNVERIFIED',
        lastTelegramSyncNote:
          'Published Telegram identity verified; dependent scheduled-link repair pending.',
      })
      .mockResolvedValueOnce(null);

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toEqual(new Date(now.getTime() + 5 * 60_000));
  });

  it('uses a slower retry timestamp for a recently missing scheduled post', async () => {
    const { schedule, prisma } = setup();
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        scheduledAt: new Date(now.getTime() - 60_000),
        telegramIdLastCheckedAt: now,
        telegramIdVerificationStatus: 'MISSING',
      });

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toEqual(new Date(now.getTime() + 30 * 60_000));
  });

  it('does not let an older missing check delay a faster unverified retry', async () => {
    const { schedule, prisma } = setup();
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        scheduledAt: new Date(now.getTime() - 60_000),
        telegramIdLastCheckedAt: now,
        telegramIdVerificationStatus: 'UNVERIFIED',
      })
      .mockResolvedValueOnce({
        scheduledAt: new Date(now.getTime() - 60_000),
        telegramIdLastCheckedAt: new Date(now.getTime() - 5 * 60_000),
        telegramIdVerificationStatus: 'MISSING',
      });

    await expect(
      schedule.nextDueAt('telegram.managed_posts.reconcile_due'),
    ).resolves.toEqual(new Date(now.getTime() + 45_000));
  });

  it('reclaims a local post if publishing was abandoned', async () => {
    const { schedule, prisma } = setup();
    const claimedAt = new Date(now.getTime() - 4 * 60_000);
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        status: 'PUBLISHING',
        scheduledAt: new Date(now.getTime() - 5 * 60_000),
        deliveryClaimExpiresAt: new Date(claimedAt.getTime() + 30_000),
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    await expect(
      schedule.nextDueAt('telegram.managed_posts.publish_due'),
    ).resolves.toEqual(new Date(claimedAt.getTime() + 30_000));
  });
  it('wakes for a scheduled post before an older active delivery becomes stale', async () => {
    const { schedule, prisma } = setup();
    const scheduledAt = new Date(now.getTime() + 20_000);
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce({ scheduledAt })
      .mockResolvedValueOnce({
        deliveryClaimExpiresAt: new Date(now.getTime() + 30_000),
      });
    await expect(
      schedule.nextDueAt('telegram.managed_posts.publish_due'),
    ).resolves.toEqual(scheduledAt);
  });
});

describe('isPublicationDueKey', () => {
  it.each([
    'telegram.managed_posts.publish_due',
    'mutual_promotion.publish_due',
    'telegram.post_batches.lifecycle',
  ])('%s runs in the publication lane', (key) => {
    expect(isPublicationDueKey(key)).toBe(true);
  });

  it.each([
    'operations.notifications.publish_due',
    'mutual_promotion.lifecycle',
    'telegram.managed_posts.reconcile_due',
    'telegram.managed_posts.organic_bot_report',
    'telegram.managed_posts.overdue_alert',
    // The bot-rights pre-check must never hold a send.
    'telegram.managed_posts.rights_precheck',
    'telegram_ad_sales.due_deletions',
  ])('%s is maintenance', (key) => {
    expect(isPublicationDueKey(key)).toBe(false);
  });
});
