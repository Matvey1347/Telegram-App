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

  it.each(Object.values(CROSS_PROMOTION_SAVE_REFUSALS))(
    'has ru and uk texts',
    (texts) => {
      expect(texts.ru).toMatch(/[а-яё]/i);
      expect(texts.uk).toMatch(/[а-яіїєґ]/i);
      for (const text of [texts.en, texts.ru, texts.uk])
        expect(text).not.toMatch(/CROSS_PROMOTION|[A-Z]{3,}_[A-Z_]+/);
    },
  );
});

describe('claimAddition', () => {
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
    });
    expect(findFirst.mock.calls[0][0].where.status.in).toContain('COMPLETED');
  });

  it('answers a plan that is busy with the one coded refusal', async () => {
    const mock = jest.fn().mockResolvedValue(null);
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
      response: { code: 'CROSS_PROMOTION_PLAN_BUSY' },
    });
  });
});
