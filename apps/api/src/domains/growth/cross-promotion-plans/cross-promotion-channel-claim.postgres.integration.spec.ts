import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';

const connection = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connection ? describe : describe.skip;

integration('channel rescheduling claim on PostgreSQL', () => {
  let db: PrismaClient;
  let store: CrossPromotionPlanPlacementStore;
  let workspaceId: string;
  let planId: string;

  beforeAll(async () => {
    const target = new URL(connection!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Tests require a disposable localhost database');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connection! }),
    });
    await db.$connect();
    workspaceId = (
      await db.workspace.create({
        data: { name: `channel-claim-test-${randomUUID()}` },
      })
    ).id;
    store = new CrossPromotionPlanPlacementStore(
      db as never,
      { shape: (_: string, plan: object) => Promise.resolve(plan) } as never,
      {} as never,
    );
  });

  const placements = [
    { telegramChannelId: 'c1', scheduledAt: '2030-01-01T10:00:00.000Z' },
  ];
  const publicationPost = {
    title: 'Post',
    publisherPublications: [{ id: 'p1', placements }],
  };

  beforeEach(async () => {
    planId = (
      await db.crossPromotionPlan.create({
        data: {
          workspaceId,
          kind: 'DIRECT_MUTUAL',
          status: 'SCHEDULED',
          title: 'channel claim test',
          targets: [],
          publicationPost,
          placementPostIds: [
            {
              telegramChannelId: 'c1',
              managedPostId: 'old',
              postGroupId: 'g',
              publicationId: 'p1',
            },
          ],
          scheduledAt: new Date('2030-01-01'),
          createdByUserId: 'test',
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    await db?.$disconnect();
  });

  const finish = (token: string) =>
    store.replacePublicationChannelPlacement(
      workspaceId,
      planId,
      'p1',
      'c1',
      { publicationPost } as never,
      {
        telegramChannelId: 'c1',
        managedPostId: 'new',
        postGroupId: 'g',
        publicationId: 'p1',
      },
      'SCHEDULED',
      token,
    );
  const read = () =>
    db.crossPromotionPlan.findUniqueOrThrow({ where: { id: planId } });

  it('links the new post although the plan was renamed meanwhile', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    const { revision } = await read();
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { title: 'renamed' },
    });
    expect((await read()).revision).toBeGreaterThan(revision);

    await finish(token);

    expect(await read()).toMatchObject({
      status: 'SCHEDULED',
      title: 'renamed',
      placementPostIds: [expect.objectContaining({ managedPostId: 'new' })],
    });
  });

  it('writes nothing over a plan that a full reschedule took over', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    const taken = await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { claimToken: randomUUID() },
    });

    await expect(finish(token)).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    await expect(
      store.markRescheduling(workspaceId, planId, 'late', { token }),
    ).rejects.toThrow('Cross-promotion plan not found');
    expect(await read()).toEqual(taken);
  });

  it('returns its own plan to a draft after a failure', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    await expect(
      store.claimChannelRescheduling(workspaceId, planId),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
    await store.markRescheduling(workspaceId, planId, 'refused', { token });
    expect(await read()).toMatchObject({
      status: 'DRAFT',
      lastError: 'refused',
    });
  });
});
