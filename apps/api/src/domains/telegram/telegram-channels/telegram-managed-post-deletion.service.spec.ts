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
}) {
  const tx = {
    telegramManagedPost: { delete: jest.fn().mockResolvedValue({}) },
  };
  const findMany = jest.fn().mockResolvedValue([post()]);
  const prisma = {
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

it('skips a live post of an active VP plan and keeps the row', async () => {
  const { service, prisma, tx } = setup({ uncertainOps: 0 });
  prisma.telegramManagedPost.findMany.mockResolvedValue([
    post({ status: 'PUBLISHED', telegramMessageIds: ['5'] }),
  ]);
  Object.assign(prisma, {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue({ title: 'Deal' }),
    },
  });
  const result = await service.deleteManagedPostsBatch('u1', 'c1', {
    postIds: ['p1'],
  });
  expect(result.results[0]).toMatchObject({
    action: 'SKIPPED',
    message: expect.stringContaining('mutual promotion «Deal»'),
  });
  expect(tx.telegramManagedPost.delete).not.toHaveBeenCalled();
});
