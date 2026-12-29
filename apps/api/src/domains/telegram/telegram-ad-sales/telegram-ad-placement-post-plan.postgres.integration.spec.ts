import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';
import { attachManagedPost, updatePlacement } from './telegram-ad-sales-placement-editing';

const connectionString = resolveAdSalesTestDatabaseUrl(process.env);
const integration = connectionString ? describe : describe.skip;

integration('The plan of a placement without a post in PostgreSQL (#9938)', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let saleId: string;
  let channelId: string;
  let postId: string;
  let userId: string;
  let memberId: string;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname))
      throw new Error('This suite requires an explicitly named localhost ad_sales_qa_* scratch database');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const name = `ZZ-9938-${randomUUID()}`;
    workspaceId = (await db.workspace.create({ data: { name, primaryCurrency: 'USD', timezone: 'UTC' } })).id;
    userId = (await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, passwordHash: 'fixture', name } })).id;
    memberId = (await db.workspaceMember.create({ data: { workspaceId, userId } })).id;
    channelId = (await db.telegramChannel.create({ data: { workspaceId, title: name } })).id;
    saleId = (
      await db.telegramAdSale.create({ data: { workspaceId, advertiserName: name, settlementCurrency: 'USD', status: 'CONFIRMED' } })
    ).id;
    postId = (
      await db.telegramPost.create({
        data: { workspaceId, telegramChannelId: channelId, telegramMessageId: '1', postDate: new Date('2026-12-01T10:00:00Z') },
      })
    ).id;
  });

  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  afterEach(async () => {
    await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId, telegramAdSaleId: saleId } });
  });

  const placement = (postPlan: 'LATER' | null = null) =>
    db.telegramAdSalePlacement.create({
      data: {
        workspaceId, telegramAdSaleId: saleId, telegramChannelId: channelId, status: 'RESERVED', postPlan,
        scheduledAt: new Date('2026-12-03T12:00:00Z'), timezone: 'UTC', pricingMode: 'MANUAL',
        expectedViews: 100, recommendedPrice: 100, minimumPrice: 100, agreedPrice: 100, currency: 'USD',
      },
    });
  /** `afterRead` runs when the request has read the placement and has written nothing yet. */
  const operations = (afterRead: () => Promise<unknown> = () => Promise.resolve()) =>
    ({
      prisma: db as PrismaService,
      workspace: () => Promise.resolve(workspaceId),
      ensurePlacementBelongsToSale: async (_workspaceId: string, _saleId: string, id: string) => {
        const row = await db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id }, include: { managedPost: true } });
        await afterRead();
        return row;
      },
      mapPlacement: (row: unknown) => row,
      appendPlacementFinancials: (row: unknown) => row,
      assertPlacementTransition: () => undefined,
      invalidateAvailabilityCache: () => undefined,
      notifyAdDeletionDueWorkChanged: () => undefined,
    }) as never;
  const attach = (id: string) => attachManagedPost(operations(), 'user', saleId, id, { telegramPostId: postId });
  const state = (id: string) =>
    db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id }, select: { telegramPostId: true, postPlan: true, timezone: true } });

  it.each([
    ['alone', {}],
    ['with a new price', { agreedPrice: 90 }],
    ['of a missed placement', { status: 'MISSED' }],
  ] as const)('does not put "no post" %s over a post linked after the placement was read', async (_name, more) => {
    const { id } = await placement();
    const answer = await updatePlacement(
      operations(() => (more as { status?: string }).status
        // A missed one keeps its status: only the link is what the edit has not seen.
        ? db.telegramAdSalePlacement.update({ where: { id }, data: { telegramPostId: postId, postPlan: null } })
        : attach(id)),
      'user', saleId, id, { ...more, postPlan: 'NONE', timezone: 'Europe/Kyiv' } as never,
    );
    // The rest of the edit does not depend on it.
    expect(await state(id)).toEqual({ telegramPostId: postId, postPlan: null, timezone: 'Europe/Kyiv' });
    expect(answer).toMatchObject({ telegramPostId: postId, postPlan: null });
  });

  it('ends with the post and no plan in whatever order two requests come', async () => {
    for (let round = 0; round < 20; round += 1) {
      const { id } = await placement('LATER');
      await Promise.all([attach(id), updatePlacement(operations(), 'user', saleId, id, { postPlan: 'NONE' })]);
      expect(await state(id)).toMatchObject({ telegramPostId: postId, postPlan: null });
      await db.telegramAdSalePlacement.delete({ where: { id } });
    }
  }, 30_000);

  it('keeps the newer removal when an edit sends a stale post', async () => {
    const { id } = await placement();
    await attach(id);
    await updatePlacement(
      operations(() => updatePlacement(operations(), 'user', saleId, id, { telegramPostId: null, postPlan: 'NONE' })),
      'user', saleId, id, { telegramPostId: postId },
    );
    expect(await state(id)).toMatchObject({ telegramPostId: null, postPlan: 'NONE' });
  });

  it('does not restore a managed post that was detached after the edit read it', async () => {
    const { id } = await placement();
    const managed = await db.telegramManagedPost.create({
      data: { workspaceId, telegramChannelId: channelId, assignedMemberId: memberId, title: 'Post', text: 'Post', status: 'DRAFT', deleteAfterHours: 24 },
    });
    await db.telegramAdSalePlacement.update({ where: { id }, data: { managedPostId: managed.id, deleteAfterHoursSnapshot: 48 } });
    await updatePlacement(
      operations(() => updatePlacement(operations(), 'user', saleId, id, { managedPostId: null, postPlan: 'NONE' })),
      'user', saleId, id, { managedPostId: managed.id },
    );
    expect(await db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id } })).toMatchObject({
      managedPostId: null, postPlan: 'NONE',
    });
  });

  it('saves the choice of a placement that has no post, also while its post is being removed', async () => {
    const { id } = await placement();
    expect(await updatePlacement(operations(), 'user', saleId, id, { postPlan: 'LATER' })).toMatchObject({ postPlan: 'LATER' });
    await attach(id);
    await updatePlacement(operations(), 'user', saleId, id, { telegramPostId: null, postPlan: 'NONE' });
    expect(await state(id)).toMatchObject({ telegramPostId: null, postPlan: 'NONE' });
  });
});
