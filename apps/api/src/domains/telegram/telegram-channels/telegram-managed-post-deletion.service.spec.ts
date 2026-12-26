/* eslint-disable @typescript-eslint/no-unsafe-assignment -- jest asymmetric matchers return any */
import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';

const post = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  title: 'T',
  status: 'FAILED',
  groupId: null,
  scheduledAt: null,
  telegramScheduledMessageIds: [],
  telegramMessageIds: [],
  telegramChannel: {},
  ...over,
});

function setup(opts: {
  uncertainOps: number;
  verified?: Record<string, unknown> | Error;
  refreshed?: Record<string, unknown> | null;
  admissionPostIds?: string[];
  findPost?: Record<string, unknown>;
}) {
  const tx = {
    telegramManagedPost: { delete: jest.fn().mockResolvedValue({}) },
  };
  const findMany = jest
    .fn()
    .mockResolvedValue([post(opts.findPost ?? {})]);
  const prisma = {
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPostScheduleAdmission: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          (opts.admissionPostIds ?? []).map((postId) => ({ postId })),
        ),
    },
    telegramManagedPost: {
      findMany,
      findFirst: jest.fn().mockResolvedValue(opts.refreshed ?? null),
    },
    telegramManagedPostSendOperation: {
      groupBy: jest
        .fn()
        .mockResolvedValue(opts.uncertainOps ? [{ postId: 'p1' }] : []),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) =>
      Promise.resolve(fn(tx)),
    ),
  };
  const reconciliation = {
    verifyManagedPostTelegramId: jest.fn(() => {
      if (opts.verified instanceof Error) throw opts.verified;
      return Promise.resolve(opts.verified);
    }),
  };
  const service = new TelegramManagedPostDeletionService(
    prisma as never,
    { workspace: jest.fn().mockResolvedValue('w1') } as never,
    { createManagedPostRevision: jest.fn() } as never,
    { findOne: jest.fn() } as never,
    { normalizePostGroupNumbering: jest.fn() } as never,
    { cancelScheduledManagedPost: jest.fn() } as never,
    reconciliation as never,
  );
  return { service, prisma, tx, reconciliation };
}

describe('TelegramManagedPostDeletionService held schedule admission', () => {
  it('skips a target linked by a scheduled post', async () => {
    const { service, tx, prisma } = setup({ uncertainOps: 0 });
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([post()])
      .mockResolvedValueOnce([
        post({
          id: 'p2',
          title: 'Dependent post',
          text: '[target](tg-post:p1)',
        }),
      ]);
    const result = await service.deleteManagedPostsBatch('u1', 'c1', {
      postIds: ['p1'],
    });
    expect(result.results[0]).toMatchObject({ skipped: true, success: false });
    expect(result.results[0].errorParams?.reason).toContain('Dependent post');
    expect(tx.telegramManagedPost.delete).not.toHaveBeenCalled();
  });
  it('skips a FAILED post with an admission and unclear outcome, keeping the post and admission', async () => {
    const { service, tx, reconciliation, prisma } = setup({
      uncertainOps: 0,
      admissionPostIds: ['p1'],
      findPost: { status: 'FAILED', telegramRemoteStatus: 'UNKNOWN' },
    });
    const result = await service.deleteManagedPostsBatch('u1', 'c1', {
      postIds: ['p1'],
    });
    expect(result.results[0]).toMatchObject({
      action: 'SKIPPED',
      success: false,
      skipped: true,
      postId: 'p1',
    });
    expect(result.results[0].errorParams?.reason).toContain(
      'verify-telegram-id',
    );
    expect(reconciliation.verifyManagedPostTelegramId).not.toHaveBeenCalled();
    expect(tx.telegramManagedPost.delete).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('TelegramManagedPostDeletionService uncertain send outcome', () => {
  it('deletes a post without uncertain sends without asking Telegram', async () => {
    const { service, tx, reconciliation } = setup({ uncertainOps: 0 });
    const result = await service.deleteManagedPostsBatch('u1', 'c1', {
      postIds: ['p1'],
    });
    expect(result.results[0].action).toBe('DELETED');
    expect(reconciliation.verifyManagedPostTelegramId).not.toHaveBeenCalled();
    expect(tx.telegramManagedPost.delete).toHaveBeenCalled();
  });

  it('keeps the post and its send evidence when Telegram check is unclear', async () => {
    const { service, tx, reconciliation } = setup({
      uncertainOps: 1,
      verified: {
        status: 'FAILED',
        telegramIdVerificationStatus: 'UNVERIFIED',
      },
    });
    const result = await service.deleteManagedPostsBatch('u1', 'c1', {
      postIds: ['p1'],
    });
    expect(reconciliation.verifyManagedPostTelegramId).toHaveBeenCalledWith(
      'u1',
      'c1',
      'p1',
      true,
    );
    expect(result.results[0].action).toBe('SKIPPED');
    expect(tx.telegramManagedPost.delete).not.toHaveBeenCalled();
  });

  it('keeps the post when the Telegram check itself fails', async () => {
    const { service, tx } = setup({
      uncertainOps: 1,
      verified: new Error('MTProto down'),
    });
    const result = await service.deleteManagedPostsBatch('u1', 'c1', {
      postIds: ['p1'],
    });
    expect(result.results[0].action).toBe('SKIPPED');
    expect(tx.telegramManagedPost.delete).not.toHaveBeenCalled();
  });

  it('deletes once Telegram confirms the post is published', async () => {
    const { service, tx } = setup({
      uncertainOps: 1,
      verified: {
        status: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
      },
      refreshed: post({ status: 'PUBLISHED' }),
    });
    const result = await service.deleteManagedPostsBatch('u1', 'c1', {
      postIds: ['p1'],
    });
    expect(result.results[0].action).toBe('DELETED');
    expect(tx.telegramManagedPost.delete).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'p1',
        status: 'PUBLISHED',
        // a send that starts after the check still blocks the delete
        sendOperations: {
          none: {
            status: { in: ['STARTED', 'UNKNOWN'] },
            updatedAt: { gt: expect.any(Date) },
          },
        },
      }),
    });
  });

  it('guards the final delete against new uncertain sends', async () => {
    const { service, tx } = setup({ uncertainOps: 0 });
    await service.deleteManagedPostsBatch('u1', 'c1', { postIds: ['p1'] });
    expect(tx.telegramManagedPost.delete).toHaveBeenCalledWith({
      where: expect.objectContaining({
        sendOperations: { none: { status: { in: ['STARTED', 'UNKNOWN'] } } },
      }),
    });
  });
});

it('skips live posts of running VP plans with one query for the batch', async () => {
  const { service, prisma, tx } = setup({ uncertainOps: 0 });
  prisma.telegramManagedPost.findMany.mockResolvedValue(
    ['p1', 'p2'].map((id) =>
      post({ id, status: 'PUBLISHED', telegramMessageIds: ['5'] }),
    ),
  );
  const findMany = jest.fn().mockResolvedValue([
    {
      title: 'Deal',
      placementPostIds: [{ managedPostId: 'p1' }, { managedPostId: 'p2' }],
    },
  ]);
  prisma.crossPromotionPlan.findMany = findMany;
  const result = await service.deleteManagedPostsBatch('u1', 'c1', {
    postIds: ['p1', 'p2'],
  });
  expect(findMany).toHaveBeenCalledTimes(1);
  expect(result.results).toHaveLength(2);
  for (const item of result.results) {
    expect(item).toMatchObject({
      action: 'SKIPPED',
      message: expect.stringContaining('mutual promotion «Deal»'),
    });
  }
  expect(tx.telegramManagedPost.delete).not.toHaveBeenCalled();
});
