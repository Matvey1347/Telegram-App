import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';

const link = (channel: string, post: string) => ({
  telegramChannelId: channel,
  managedPostId: post,
});

/** Only read operations exist, so any write by a read method fails the test. */
function setup(plan: Record<string, unknown> | null) {
  const prisma = {
    crossPromotionPlan: { findFirst: jest.fn().mockResolvedValue(plan) },
    telegramManagedPost: {
      findMany: jest.fn().mockResolvedValue([{ id: 'kept' }]),
    },
  };
  const resolver = { resolve: jest.fn().mockResolvedValue(['resolved']) };
  const store = new CrossPromotionPlanPlacementStore(
    prisma as never,
    {} as never,
    resolver as never,
  );
  return { prisma, resolver, store };
}

describe('cross-promotion placement reads', () => {
  const linked = [link('channel-1', 'kept'), link('channel-2', 'deleted')];

  it('reads linked posts of the claimed revision only', async () => {
    const { prisma, store } = setup({
      status: 'RESCHEDULING',
      placementPostIds: linked,
    });

    await expect(store.placementsForReschedule('w', 'p', 4)).resolves.toEqual([
      linked[0],
    ]);
    expect(prisma.crossPromotionPlan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'p',
          workspaceId: 'w',
          status: 'RESCHEDULING',
          revision: 4,
        },
      }),
    );
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'w', id: { in: ['kept', 'deleted'] } },
      select: { id: true },
    });
  });

  it.each([
    ['CANCELLED', 'CROSS_PROMOTION_PLAN_CANCELLED'],
    ['RESCHEDULING', 'CROSS_PROMOTION_PLAN_HELD'],
  ])('refuses an unclaimed read of a %s plan', async (status, code) => {
    const { store } = setup({ status, placementPostIds: linked });

    await expect(store.placementsForReschedule('w', 'p')).rejects.toMatchObject(
      { response: { code } },
    );
  });

  it('adds nothing to a plan that has not started', async () => {
    const { store } = setup({
      status: 'SCHEDULED',
      scheduledAt: new Date('2100-01-01T00:00:00.000Z'),
    });

    await expect(store.unsentAdditions('w', 'p', {} as never)).resolves.toEqual(
      [],
    );
  });

  it('reads the slots and posts of one publication', async () => {
    const publicationPost = {
      publisherPublications: [
        {
          id: 'pub',
          placements: [
            { telegramChannelId: 'channel-1', scheduledAt: 'at', extra: 1 },
          ],
        },
      ],
    };
    const { resolver, store } = setup({
      publicationPost,
      placementPostIds: linked,
    });

    await expect(
      store.publicationScheduleForUpdate('w', 'p', 'pub'),
    ).resolves.toEqual([{ telegramChannelId: 'channel-1', scheduledAt: 'at' }]);
    await expect(
      store.publicationScheduleForUpdate('w', 'p', 'other'),
    ).rejects.toThrow('Partner post publication not found');
    await expect(
      store.managedPostsForPublicationUpdate('w', 'p', 'pub'),
    ).resolves.toEqual(['resolved']);
    expect(resolver.resolve).toHaveBeenCalledWith({
      workspaceId: 'w',
      placementPostIds: linked,
      publicationPost,
      publicationId: 'pub',
    });
  });

  it('reports a missing plan', async () => {
    const { store } = setup(null);

    await expect(store.placementsForReschedule('w', 'p')).rejects.toThrow(
      'Cross-promotion plan not found',
    );
    await expect(store.schedulingState('w', 'p')).rejects.toThrow(
      'Cross-promotion plan not found',
    );
  });
});
