import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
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
    db = testPrismaClient({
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
    await db.crossPromotionPlan.deleteMany({ where: { workspaceId } });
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

  const finish = (
    token: string,
    status: 'SCHEDULED' | 'RESCHEDULING' = 'SCHEDULED',
    target = store,
  ) =>
    target.writeChannelReplacement(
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
      status,
      token,
    );
  const read = () =>
    db.crossPromotionPlan.findUniqueOrThrow({ where: { id: planId } });

  it('persists the job claim identity when the full reschedule takes the plan', async () => {
    const token = randomUUID();
    const revision = await store.claimRescheduling(
      workspaceId,
      planId,
      undefined,
      undefined,
      token,
    );
    expect(await read()).toMatchObject({
      status: 'RESCHEDULING',
      claimType: 'RESCHEDULING',
      claimToken: token,
      revision,
    });
  });

  it('lets a full reschedule recover an interrupted channel claim after its timeout', async () => {
    await store.claimChannelRescheduling(workspaceId, planId);
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    const revision = await store.claimRescheduling(workspaceId, planId, {
      kind: 'DIRECT_MUTUAL',
      title: 'replacement',
      publisherChannelIds: ['c1'],
      targets: [],
      publicationPost,
      scheduledAt: '2030-01-01T10:00:00.000Z',
    } as never);
    expect(await read()).toMatchObject({
      status: 'RESCHEDULING',
      claimType: 'RESCHEDULING',
      revision,
    });
  });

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

  it('links the new post first and keeps the claim until the end', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    expect(await store.linksPost(workspaceId, 'new')).toBe(false);

    await finish(token, 'RESCHEDULING');

    expect(await store.linksPost(workspaceId, 'new')).toBe(true);
    expect(await store.linksPost(workspaceId, 'old')).toBe(false);
    expect(await read()).toMatchObject({
      status: 'RESCHEDULING',
      claimToken: token,
    });
    await finish(token);
    expect(await read()).toMatchObject({ status: 'SCHEDULED' });
  });

  it('finds the new post in the plan that a merge moved it to', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    await finish(token, 'RESCHEDULING');
    const { id, revision, ...source } = await read();
    expect([id, revision]).toEqual([planId, expect.any(Number)]);
    await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: source.kind,
        title: 'merged',
        targets: [],
        publicationPost,
        placementPostIds: source.placementPostIds as object[],
        scheduledAt: source.scheduledAt,
        createdByUserId: 'test',
      },
    });
    await db.crossPromotionPlan.delete({ where: { id: planId } });

    expect(await store.linksPost(workspaceId, 'new')).toBe(true);
    expect(await store.linksPost('another-workspace', 'new')).toBe(false);
  });

  it('does not delete a plan that got a new post after cancellation read it', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    const plans = new CrossPromotionPlansService(
      {
        crossPromotionPlan: {
          findFirst: async (
            args: Parameters<typeof db.crossPromotionPlan.findFirst>[0],
          ) => {
            const row = await db.crossPromotionPlan.findFirst(args);
            await finish(token);
            return row;
          },
        },
        $transaction: db.$transaction.bind(db),
      } as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(plans.remove('user', planId)).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    expect(await read()).toMatchObject({
      status: 'SCHEDULED',
      placementPostIds: [expect.objectContaining({ managedPostId: 'new' })],
    });
  });

  it('keeps the time that a neighbouring slot got between the read and the write', async () => {
    const neighbour = (scheduledAt: string) => ({
      ...publicationPost,
      publisherPublications: [
        ...publicationPost.publisherPublications,
        { id: 'p2', placements: [{ telegramChannelId: 'c2', scheduledAt }] },
      ],
    });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { publicationPost: neighbour('2030-01-02T10:00:00.000Z') },
    });
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    const plans = db.crossPromotionPlan;
    let moved = false;
    const racing = new CrossPromotionPlanPlacementStore(
      {
        crossPromotionPlan: {
          findFirst: async (args: Parameters<typeof plans.findFirst>[0]) => {
            const row = await plans.findFirst(args);
            if (!moved)
              await plans.update({
                where: { id: planId },
                data: {
                  publicationPost: neighbour('2030-01-03T10:00:00.000Z'),
                },
              });
            moved = true;
            return row;
          },
          updateManyAndReturn: plans.updateManyAndReturn.bind(plans),
        },
      } as never,
      { shape: (_: string, plan: object) => Promise.resolve(plan) } as never,
      {} as never,
    );

    await finish(token, 'SCHEDULED', racing);

    expect(await read()).toMatchObject({
      publicationPost: neighbour('2030-01-03T10:00:00.000Z'),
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
