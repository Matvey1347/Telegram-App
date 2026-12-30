import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';

type PostRow = { id: string; telegramChannelId: string; status: string };
type PostFilter = { OR: { id: string; telegramChannelId: string }[] };
type PlanFilter = {
  id: string;
  workspaceId: string;
  status?: string;
  placementPostIds?: { equals: unknown };
};
type PlanData = { status: string; placementPostIds: unknown };

/** One plan with two publishing channels and the posts linked to it. */
function setup(status = 'DRAFT', posts: PostRow[] = []) {
  const plan = {
    id: 'plan-1',
    workspaceId: 'workspace-1',
    status,
    kind: 'OWN_CHANNELS',
    title: 'Promotion',
    advertiserId: null,
    partnerTelegramUsername: null,
    publisherChannelIds: ['channel-1', 'channel-2'],
    partnerChannelIds: [],
    targets: [],
    publicationPost: { title: 'Post' },
    scheduledAt: new Date('2100-01-01T10:00:00.000Z'),
    trackingEndsAt: null,
    placementPostIds: posts.map((post) => ({
      telegramChannelId: post.telegramChannelId,
      managedPostId: post.id,
    })) as unknown,
  };
  const matches = (where: PlanFilter) =>
    where.id === plan.id &&
    where.workspaceId === plan.workspaceId &&
    (!where.status || where.status === plan.status) &&
    (!where.placementPostIds ||
      JSON.stringify(where.placementPostIds.equals) ===
        JSON.stringify(plan.placementPostIds));
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn(({ where }: { where: PlanFilter }) =>
        Promise.resolve(matches(where) ? plan : null),
      ),
      count: jest.fn(({ where }: { where: PlanFilter }) =>
        Promise.resolve(matches(where) ? 1 : 0),
      ),
      update: jest.fn(({ data }: { data: PlanData }) =>
        Promise.resolve(Object.assign(plan, data)),
      ),
      updateMany: jest.fn(
        ({ where, data }: { where: PlanFilter; data: PlanData }) => {
          if (!matches(where)) return Promise.resolve({ count: 0 });
          Object.assign(plan, data);
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    telegramManagedPost: {
      findMany: jest.fn(({ where }: { where: PostFilter }) =>
        Promise.resolve(
          posts.filter((post) =>
            where.OR.some(
              (wanted) =>
                wanted.id === post.id &&
                wanted.telegramChannelId === post.telegramChannelId,
            ),
          ),
        ),
      ),
    },
    telegramChannel: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'channel-1',
          title: 'First',
          photoUrl: 'https://cdn.test/1.jpg',
          presentationIcon: null,
        },
      ]),
    },
  };
  const readService = { shape: jest.fn().mockResolvedValue({ shaped: true }) };
  const store = new CrossPromotionPlanPlacementStore(
    prisma as never,
    readService as never,
    {} as never,
  );
  const placements = (ids: string[]) =>
    posts
      .filter((post) => ids.includes(post.id))
      .map((post) => ({
        telegramChannelId: post.telegramChannelId,
        managedPostId: post.id,
      }));
  return { plan, prisma, readService, store, placements };
}

const post = (id: string, channel: string, status: string): PostRow => ({
  id,
  telegramChannelId: `channel-${channel}`,
  status,
});

describe('CrossPromotionPlanPlacementStore', () => {
  it('marks the plan scheduled only when every expected post is accepted', async () => {
    const { plan, store, placements, readService } = setup('DRAFT', [
      post('a', '1', 'SCHEDULED'),
      post('b', '2', 'DRAFT'),
    ]);

    await store.savePlacements('workspace-1', 'plan-1', {
      placements: placements(['a', 'b']),
    });
    expect(plan.status).toBe('DRAFT');

    await store.savePlacements('workspace-1', 'plan-1', {
      placements: placements(['a']),
    });
    expect(plan.status).toBe('DRAFT');
    expect(readService.shape).toHaveBeenCalledTimes(2);
  });

  it('accepts the plan once all posts are scheduled and rejects foreign input', async () => {
    const { plan, store, placements } = setup('DRAFT', [
      post('a', '1', 'SCHEDULED'),
      post('b', '2', 'PUBLISHED'),
    ]);

    await store.savePlacements('workspace-1', 'plan-1', {
      placements: placements(['a', 'b']),
    });
    expect(plan.status).toBe('SCHEDULED');

    await expect(
      store.savePlacements('workspace-1', 'plan-1', {
        placements: [{ telegramChannelId: 'channel-9', managedPostId: 'a' }],
      }),
    ).rejects.toThrow('Placement channel is not part of this plan');
    await expect(
      store.savePlacements('workspace-1', 'plan-1', {
        placements: [{ telegramChannelId: 'channel-1', managedPostId: 'gone' }],
      }),
    ).rejects.toThrow('One or more scheduled posts are unavailable');
    await expect(
      store.savePlacements('workspace-2', 'plan-1', { placements: [] }),
    ).rejects.toThrow('Cross-promotion plan not found');
  });

  describe('a link written in the creating transaction', () => {
    const woken: string[] = [];
    const onWake = (key: string) => woken.push(key);
    beforeEach(() => {
      woken.length = 0;
      scheduledTaskWakeNotifier.on('changed', onWake);
    });
    afterEach(() => scheduledTaskWakeNotifier.off('changed', onWake));

    /** The store gets an outer client that fails on any use: only `tx` counts. */
    function inTransaction(status = 'DRAFT', posts: PostRow[] = []) {
      const world = setup(status, posts);
      const store = new CrossPromotionPlanPlacementStore(
        {} as never,
        world.readService as never,
        {} as never,
      );
      return { ...world, store, tx: world.prisma as never };
    }

    it('writes the draft through the transaction only, without a wake-up', async () => {
      const { plan, store, tx, placements } = inTransaction(
        'DRAFT',
        [post('a', '1', 'DRAFT')],
      );

      await store.savePlacements(
        'workspace-1',
        'plan-1',
        { placements: placements(['a']), lastError: null },
        tx,
      );

      expect(plan.placementPostIds).toEqual(placements(['a']));
      expect(plan.status).toBe('DRAFT');
      expect(woken).toEqual([]);
    });

    it('fails inside the transaction for a missing plan or a foreign channel', async () => {
      const { store, tx, placements } = inTransaction('DRAFT', [
        post('a', '1', 'DRAFT'),
        post('x', '9', 'DRAFT'),
      ]);

      await expect(
        store.savePlacements(
          'workspace-2',
          'plan-1',
          { placements: placements(['a']) },
          tx,
        ),
      ).rejects.toThrow('Cross-promotion plan not found');
      await expect(
        store.savePlacements(
          'workspace-1',
          'plan-1',
          { placements: placements(['x']) },
          tx,
        ),
      ).rejects.toThrow('Placement channel is not part of this plan');
    });
  });

  describe('a write made by a job', () => {
    const woken: string[] = [];
    const onWake = (key: string) => woken.push(key);
    beforeEach(() => {
      woken.length = 0;
      scheduledTaskWakeNotifier.on('changed', onWake);
    });
    afterEach(() => scheduledTaskWakeNotifier.off('changed', onWake));

    it('applies to the draft it last saw and wakes the lifecycle only once scheduled', async () => {
      const { plan, store, placements, readService } = setup('DRAFT', [
        post('a', '1', 'SCHEDULED'),
        post('b', '2', 'SCHEDULED'),
      ]);
      plan.placementPostIds = [];

      await expect(
        store.saveDraftPlacements(
          'workspace-1',
          'plan-1',
          { placements: placements(['a']), lastError: null },
          [],
        ),
      ).resolves.toBe(true);
      expect(plan.status).toBe('DRAFT');
      expect(woken).toEqual([]);

      await expect(
        store.saveDraftPlacements(
          'workspace-1',
          'plan-1',
          { placements: placements(['a', 'b']), lastError: null },
          placements(['a']),
        ),
      ).resolves.toBe(true);
      expect(plan.status).toBe('SCHEDULED');
      expect(woken).toEqual(['mutual_promotion.lifecycle']);
      expect(readService.shape).not.toHaveBeenCalled();
    });

    it('leaves alone a plan that is no longer a draft', async () => {
      const taken = setup('RESCHEDULING', [post('a', '1', 'SCHEDULED')]);

      await expect(
        taken.store.saveDraftPlacements(
          'workspace-1',
          'plan-1',
          { placements: [], lastError: 'late' },
          taken.placements(['a']),
        ),
      ).resolves.toBe(false);
      expect(taken.plan).toMatchObject({
        status: 'RESCHEDULING',
        placementPostIds: taken.placements(['a']),
      });
      await expect(
        taken.store.holdsDraft(
          'workspace-1',
          'plan-1',
          taken.placements(['a']),
        ),
      ).resolves.toBe(false);
    });

    it('leaves alone a draft whose placements were rewritten meanwhile', async () => {
      const { plan, store, placements } = setup('DRAFT', [
        post('a', '1', 'SCHEDULED'),
        post('b', '2', 'SCHEDULED'),
      ]);
      plan.placementPostIds = placements(['b']);

      await expect(
        store.holdsDraft('workspace-1', 'plan-1', placements(['a'])),
      ).resolves.toBe(false);
      await expect(
        store.saveDraftPlacements(
          'workspace-1',
          'plan-1',
          { placements: placements(['a', 'b']), lastError: null },
          placements(['a']),
        ),
      ).resolves.toBe(false);
      expect(plan).toMatchObject({
        status: 'DRAFT',
        placementPostIds: placements(['b']),
      });
      expect(woken).toEqual([]);
      await expect(
        store.holdsDraft('workspace-1', 'plan-1', placements(['b'])),
      ).resolves.toBe(true);
    });

    it('reports a removed plan as not its own and a missing post as an error', async () => {
      const { store, placements } = setup('DRAFT', [
        post('a', '1', 'SCHEDULED'),
      ]);

      await expect(
        store.saveDraftPlacements(
          'workspace-2',
          'plan-1',
          { placements: placements(['a']), lastError: null },
          placements(['a']),
        ),
      ).resolves.toBe(false);
      await expect(
        store.saveDraftPlacements(
          'workspace-1',
          'plan-1',
          {
            placements: [
              { telegramChannelId: 'channel-2', managedPostId: 'gone' },
            ],
            lastError: null,
          },
          placements(['a']),
        ),
      ).rejects.toThrow('One or more scheduled posts are unavailable');
    });
  });

  it('reads the placements whose posts still exist with their statuses', async () => {
    const { plan, store } = setup('DRAFT', [post('a', '1', 'DRAFT')]);
    plan.placementPostIds = [
      { telegramChannelId: 'channel-1', managedPostId: 'a' },
      { telegramChannelId: 'channel-2', managedPostId: 'deleted' },
    ];

    const state = await store.schedulingState('workspace-1', 'plan-1');

    expect(state.status).toBe('DRAFT');
    expect(state.placements.map((item) => item.managedPostId)).toEqual(['a']);
    expect([...state.statusById]).toEqual([['a', 'DRAFT']]);
    expect(state.dto.scheduledAt).toBe('2100-01-01T10:00:00.000Z');
  });

  it('resumes only a draft whose posts need no check', async () => {
    const ready = setup('DRAFT', [
      post('a', '1', 'SCHEDULED'),
      post('b', '2', 'DRAFT'),
    ]);
    const context = await ready.store.resumeSchedulingContext(
      'workspace-1',
      'plan-1',
    );
    expect([...context.pendingPostIds]).toEqual(['b']);
    expect(context.placements).toHaveLength(2);

    await expect(
      setup('SCHEDULED').store.resumeSchedulingContext('workspace-1', 'plan-1'),
    ).rejects.toThrow('Only an incomplete promotion can resume');
    await expect(
      setup('DRAFT', [post('a', '1', 'FAILED')]).store.resumeSchedulingContext(
        'workspace-1',
        'plan-1',
      ),
    ).rejects.toThrow('Check the failed Telegram publication');
  });

  it('describes channels of the workspace for failed steps', async () => {
    const { prisma, store } = setup();

    await expect(
      store.channelSummaries('workspace-1', ['channel-1']),
    ).resolves.toEqual([
      {
        id: 'channel-1',
        title: 'First',
        avatarPresentation: {
          type: 'image',
          id: 'channel-1',
          url: 'https://cdn.test/1.jpg',
        },
      },
    ]);
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-1', id: { in: ['channel-1'] } },
      }),
    );
  });
});

describe('rescheduling cleanup records', () => {
  const rescheduling = (revision: number) => ({
    id: 'plan-1',
    workspaceId: 'workspace-1',
    status: 'RESCHEDULING',
    revision,
    placementPostIds: [
      { telegramChannelId: 'c1', managedPostId: 'sent' },
      { telegramChannelId: 'c2', managedPostId: 'draft' },
      { telegramChannelId: 'c3', managedPostId: 'gone' },
    ],
  });
  const post = (id: string, over: object = {}) => ({
    id,
    status: 'DRAFT',
    telegramMessageIds: [],
    telegramScheduledMessageIds: [],
    telegramRemoteStatus: null,
    ...over,
  });
  const storeWith = (plan: ReturnType<typeof rescheduling> | null) => {
    const updateMany = jest.fn(
      ({ where }: { where: { revision: number } }) =>
        Promise.resolve({ count: plan && where.revision === plan.revision ? 1 : 0 }),
    );
    const prisma = {
      crossPromotionPlan: {
        findFirst: jest.fn(() => Promise.resolve(plan)),
        updateMany,
      },
      telegramManagedPost: {
        findMany: jest.fn(() =>
          Promise.resolve([
            post('sent', { status: 'PUBLISHED' }),
            post('draft'),
          ]),
        ),
      },
    };
    const store = new CrossPromotionPlanPlacementStore(
      prisma as never,
      {} as never,
      {} as never,
    );
    return { store, updateMany };
  };

  it('lists the linked posts that exist and the ones Telegram holds', async () => {
    const { store } = storeWith(rescheduling(4));
    await expect(store.cleanupState('workspace-1', 'plan-1')).resolves.toEqual({
      status: 'RESCHEDULING',
      revision: 4,
      placements: [
        { telegramChannelId: 'c1', managedPostId: 'sent' },
        { telegramChannelId: 'c2', managedPostId: 'draft' },
      ],
      remotePostIds: ['sent'],
      cancelledPostIds: [],
      inFlightPostIds: [],
    });
  });

  it('answers null for a plan that is gone', async () => {
    const { store } = storeWith(null);
    await expect(store.cleanupState('workspace-1', 'plan-1')).resolves.toBeNull();
  });

  it('frees the plan only for the revision that took it', async () => {
    const { store, updateMany } = storeWith(rescheduling(4));
    await expect(store.finishCleanup('workspace-1', 'plan-1', 3)).resolves.toBe(false);
    await expect(store.finishCleanup('workspace-1', 'plan-1', 4)).resolves.toBe(true);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 'plan-1',
        workspaceId: 'workspace-1',
        status: 'RESCHEDULING',
        revision: 4,
        OR: [{ claimType: null }, { claimType: 'RESCHEDULING' }],
      },
      data: { placementPostIds: [], status: 'DRAFT', lastError: null },
    });
  });
});
