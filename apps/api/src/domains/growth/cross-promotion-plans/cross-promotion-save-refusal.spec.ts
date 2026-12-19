import { CROSS_PROMOTION_SAVE_REFUSALS } from '@telegram-system/shared';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { saveRefusal } from './cross-promotion-save-refusal';

describe('saveRefusal', () => {
  it.each(
    Object.keys(CROSS_PROMOTION_SAVE_REFUSALS) as Array<
      keyof typeof CROSS_PROMOTION_SAVE_REFUSALS
    >,
  )('%s carries its code, status and English text', (code) => {
    const error = saveRefusal(code);
    expect(error.getStatus()).toBe(CROSS_PROMOTION_SAVE_REFUSALS[code].status);
    expect(error.getResponse()).toMatchObject({
      code,
      message: CROSS_PROMOTION_SAVE_REFUSALS[code].en,
    });
  });

  it('every refusal has English text without a raw code', () => {
    for (const { en } of Object.values(CROSS_PROMOTION_SAVE_REFUSALS))
      expect(en).not.toMatch(/[A-Z]{3,}_[A-Z_]+/);
  });
});

describe('claimAddition', () => {
  it('takes an expired addition claim and preserves its original status', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      status: 'RESCHEDULING',
      revision: 4,
      claimType: 'ADDITION',
      claimPreviousStatus: 'ACTIVE',
      claimToken: 'old',
      updatedAt: new Date(Date.now() - 6 * 60_000),
    });
    const updateManyAndReturn = jest.fn().mockResolvedValue([{ revision: 5 }]);
    const store = new CrossPromotionPlanPlacementStore(
      { crossPromotionPlan: { findFirst, updateManyAndReturn } } as never,
      {} as never,
      {} as never,
    );
    await expect(store.claimAddition('ws', 'plan')).resolves.toMatchObject({
      previousStatus: 'ACTIVE',
      token: expect.any(String),
    });
  });
  const store = (status: string) => {
    const updateManyAndReturn = jest.fn().mockResolvedValue([{ revision: 5 }]);
    const findFirst = jest.fn().mockResolvedValue({ status, revision: 4 });
    const prisma = { crossPromotionPlan: { findFirst, updateManyAndReturn } };
    return {
      claim: () =>
        new CrossPromotionPlanPlacementStore(
          prisma as never,
          {} as never,
          {} as never,
        ).claimAddition('ws', 'plan'),
      findFirst,
    };
  };

  it('takes a finished plan too, so a new future partner post can be added to it', async () => {
    const { claim, findFirst } = store('COMPLETED');
    await expect(claim()).resolves.toEqual({
      previousStatus: 'COMPLETED',
      revision: 5,
      token: expect.any(String),
    });
    expect(findFirst.mock.calls[0][0].where.OR[0].status.in).toContain(
      'COMPLETED',
    );
  });

  it('answers a plan that is busy with the one coded refusal', async () => {
    // No claimable plan, but one is held by a running change.
    const mock = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'plan' });
    const prisma = {
      crossPromotionPlan: { findFirst: mock, updateManyAndReturn: jest.fn() },
    };
    await expect(
      new CrossPromotionPlanPlacementStore(
        prisma as never,
        {} as never,
        {} as never,
      ).claimAddition('ws', 'plan'),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
  });
});
