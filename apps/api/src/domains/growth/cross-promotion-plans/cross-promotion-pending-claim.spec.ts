import { claimAddition } from './cross-promotion-addition-claim';

it('allows a stale pending claim to be taken only for the same debt', async () => {
  const row = {
    status: 'RESCHEDULING',
    revision: 1,
    claimPreviousStatus: 'ACTIVE',
    claimToken: 'pending:debt-a:00000000-0000-4000-8000-000000000001',
  };
  const update = jest.fn().mockResolvedValue([{ revision: 2 }]);
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue(row),
      updateManyAndReturn: update,
    },
    crossPromotionPendingPlacement: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  await expect(
    claimAddition(prisma as never, 'workspace', 'plan', 'debt-b'),
  ).rejects.toMatchObject({ response: { code: 'CROSS_PROMOTION_PLAN_HELD' } });
  await expect(
    claimAddition(prisma as never, 'workspace', 'plan'),
  ).rejects.toMatchObject({ response: { code: 'CROSS_PROMOTION_PLAN_HELD' } });
  expect(update).not.toHaveBeenCalled();
  await expect(
    claimAddition(prisma as never, 'workspace', 'plan', 'debt-a'),
  ).resolves.toMatchObject({ previousStatus: 'ACTIVE' });
  expect(update).toHaveBeenCalledTimes(1);
});

it('allows a closed debt claim to be recovered by another operation', async () => {
  const row = {
    status: 'RESCHEDULING',
    revision: 1,
    claimPreviousStatus: 'ACTIVE',
    claimToken: 'pending:debt-a:00000000-0000-4000-8000-000000000001',
  };
  const findPending = jest.fn((args: { where: unknown }) => {
    void args;
    return Promise.resolve({ id: 'debt-a' });
  });
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue(row),
      updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 2 }]),
    },
    crossPromotionPendingPlacement: { findFirst: findPending },
  };
  await expect(
    claimAddition(prisma as never, 'workspace', 'plan'),
  ).resolves.toMatchObject({ previousStatus: 'ACTIVE' });
  expect(findPending.mock.calls[0][0].where).toEqual({
    id: 'debt-a',
    workspaceId: 'workspace',
    planId: 'plan',
    placementPostIds: { equals: [] },
    OR: [{ dismissedAt: { not: null } }, { resolvedAt: { not: null } }],
  });
});

it('preserves recovery of legacy unmarked stale additions', async () => {
  const row = {
    status: 'RESCHEDULING',
    revision: 1,
    claimPreviousStatus: 'ACTIVE',
    claimToken: 'ordinary-token',
  };
  const update = jest.fn().mockResolvedValue([{ revision: 2 }]);
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue(row),
      updateManyAndReturn: update,
    },
  };
  await expect(
    claimAddition(prisma as never, 'workspace', 'plan', 'debt-a'),
  ).resolves.toMatchObject({ previousStatus: 'ACTIVE' });
  expect(update).toHaveBeenCalledTimes(1);
});
