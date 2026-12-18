import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { RESCHEDULING_TIMEOUT_MS } from './cross-promotion-plan-input';

type Row = { status: string; revision: number; updatedAt: Date };

/** One started plan; `updateManyAndReturn` honours the status/revision it is asked to take. */
function storeFor(row: Row) {
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn(
        ({ where }: { where: { status?: unknown; OR?: unknown } }) => {
          const statuses = (
            where.status as { in?: string[] } | string | undefined
          ) as { in?: string[] } | string | undefined;
          if (typeof statuses === 'string')
            return Promise.resolve(row.status === statuses ? row : null);
          const list = statuses?.in;
          const stale =
            row.status === 'RESCHEDULING' &&
            row.updatedAt.getTime() < Date.now() - RESCHEDULING_TIMEOUT_MS;
          return Promise.resolve(
            (list && list.includes(row.status)) || (where.OR && stale)
              ? row
              : null,
          );
        },
      ),
      updateManyAndReturn: jest.fn(
        ({ where }: { where: { status: string; revision: number } }) => {
          if (where.status !== row.status || where.revision !== row.revision)
            return Promise.resolve([]);
          row.status = 'RESCHEDULING';
          row.updatedAt = new Date();
          return Promise.resolve([{ revision: row.revision }]);
        },
      ),
    },
  };
  return new CrossPromotionPlanPlacementStore(
    prisma as never,
    {} as never,
    {} as never,
  );
}

describe('claimAddition on a plan held by an earlier addition', () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

  it('refuses a plan another change took a moment ago, in words', async () => {
    const store = storeFor({
      status: 'RESCHEDULING',
      revision: 3,
      updatedAt: minutesAgo(1),
    });
    await expect(store.claimAddition('ws', 'plan')).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
  });

  it('takes back a plan whose earlier claim was never released (the process died)', async () => {
    const store = storeFor({
      status: 'RESCHEDULING',
      revision: 3,
      updatedAt: minutesAgo(10),
    });
    await expect(store.claimAddition('ws', 'plan')).resolves.toEqual({
      previousStatus: 'ACTIVE',
      revision: 3,
    });
  });
});
