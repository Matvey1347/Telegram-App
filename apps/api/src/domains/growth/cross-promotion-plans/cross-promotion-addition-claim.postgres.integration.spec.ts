import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { saveCompletedPlan } from './cross-promotion-completed-save';

const connection = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connection ? describe : describe.skip;

integration('addition claim on PostgreSQL', () => {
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
    const workspace = await db.workspace.create({
      data: { name: `claim-test-${randomUUID()}` },
    });
    workspaceId = workspace.id;
    store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
  });

  beforeEach(async () => {
    const plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status: 'ACTIVE',
        title: 'claim test',
        targets: [],
        publicationPost: {},
        scheduledAt: new Date('2020-01-01'),
        createdByUserId: 'test',
      },
    });
    planId = plan.id;
  });

  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    await db?.$disconnect();
  });

  const race = (claimStore = store) =>
    Promise.allSettled([
      claimStore.claimAddition(workspaceId, planId),
      claimStore.claimAddition(workspaceId, planId),
    ]);
  const winner = (results: Awaited<ReturnType<typeof race>>) => {
    const successes = results.filter((result) => result.status === 'fulfilled');
    expect(successes).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    return successes[0].value;
  };

  it('does not release an addition claim as reschedule cleanup, even at the same revision', async () => {
    const claim = await store.claimAddition(workspaceId, planId);
    expect((await store.cleanupState(workspaceId, planId))?.claimType).toBe(
      'ADDITION',
    );
    await expect(
      store.finishCleanup(workspaceId, planId, claim.revision),
    ).resolves.toBe(false);
    const row = await db.crossPromotionPlan.findUniqueOrThrow({
      where: { id: planId },
    });
    expect(row).toMatchObject({
      status: 'RESCHEDULING',
      claimType: 'ADDITION',
      claimToken: claim.token,
    });
  });

  it('keeps a channel reschedule claim out of full-plan cleanup', async () => {
    const token = await store.claimChannelRescheduling(workspaceId, planId);
    const state = await store.cleanupState(workspaceId, planId);
    expect(state?.claimType).toBe('CHANNEL_RESCHEDULING');
    await expect(
      store.finishCleanup(workspaceId, planId, state!.revision),
    ).resolves.toBe(false);
    const row = await db.crossPromotionPlan.findUniqueOrThrow({
      where: { id: planId },
    });
    expect(row).toMatchObject({
      status: 'RESCHEDULING',
      claimType: 'CHANNEL_RESCHEDULING',
      claimToken: token,
    });
  });

  it('lets exactly one simultaneous addition take a free plan', async () => {
    winner(await race());
  });

  it('refuses preflight when the claim token is not the current token', async () => {
    const claim = await store.claimAddition(workspaceId, planId);
    await expect(
      store.preflightAddition(
        workspaceId,
        planId,
        {} as never,
        { ...claim, token: randomUUID() },
        [],
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
  });

  it('refuses preflight for a full rescheduling claim even with the same token', async () => {
    const claim = await store.claimAddition(workspaceId, planId);
    const row = await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { claimType: 'RESCHEDULING' },
    });
    await expect(
      store.preflightAddition(
        workspaceId,
        planId,
        {} as never,
        { ...claim, revision: row.revision },
        [],
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
  });

  it('allows one takeover after five minutes and fences the old owner', async () => {
    const old = await store.claimAddition(workspaceId, planId);
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: {
        updatedAt: new Date(Date.now() - 6 * 60_000),
      },
    });
    let reads = 0;
    let unblock!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const synchronizedDb = db.$extends({
      query: {
        crossPromotionPlan: {
          async findFirst({ args, query }) {
            const result = await query(args);
            if (++reads <= 2) {
              if (reads === 2) unblock();
              await bothRead;
            }
            return result;
          },
        },
      },
    });
    const synchronizedStore = new CrossPromotionPlanPlacementStore(
      synchronizedDb as never,
      {} as never,
      {} as never,
    );
    const next = winner(await race(synchronizedStore));
    expect(next.token).not.toBe(old.token);
    expect(next.previousStatus).toBe('ACTIVE');
    await store.releaseAddition(workspaceId, planId, old);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({ where: { id: planId } }),
    ).toMatchObject({ status: 'RESCHEDULING', claimToken: next.token });
    await expect(
      saveCompletedPlan(
        db as never,
        {} as never,
        workspaceId,
        planId,
        {} as never,
        { links: [], claim: old },
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    await store.releaseAddition(workspaceId, planId, next);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({ where: { id: planId } }),
    ).toMatchObject({ status: 'ACTIVE', claimToken: null });
  });

  it('never takes an old full rescheduling claim', async () => {
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: {
        status: 'RESCHEDULING',
        claimType: 'RESCHEDULING',
        claimToken: randomUUID(),
        updatedAt: new Date(Date.now() - 6 * 60_000),
      },
    });
    await expect(
      store.claimAddition(workspaceId, planId),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
  });

  it('lets only the same pending publication recover its interrupted claim', async () => {
    const old = await store.claimAddition(workspaceId, planId, 'debt-a');
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    await expect(
      store.claimAddition(workspaceId, planId, 'debt-b'),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
    await expect(
      store.claimAddition(workspaceId, planId),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
    const attempts = await Promise.allSettled([
      store.claimAddition(workspaceId, planId, 'debt-a'),
      store.claimAddition(workspaceId, planId, 'debt-a'),
    ]);
    const acquired = attempts.filter((result) => result.status === 'fulfilled');
    expect(acquired).toHaveLength(1);
    expect(
      attempts.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    await store.releaseAddition(workspaceId, planId, old);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({ where: { id: planId } }),
    ).toMatchObject({ claimToken: acquired[0].value.token });
  });
});
