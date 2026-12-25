import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

/** A sold ad stays in the channel it was sold for. */
integration('Move of a post that belongs to an ad sale (PostgreSQL)', () => {
  let db: PrismaClient;
  let userId: string;
  const workspaceIds: string[] = [];

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Requires an explicitly configured localhost database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    userId = (
      await db.user.create({
        data: {
          email: `move-ad-sale-${randomUUID()}@example.invalid`,
          passwordHash: 'fixture',
          name: 'Synthetic QA',
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: workspaceIds.splice(0) } },
    });
  });
  afterAll(async () => {
    await db?.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  async function world(
    sold: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput>,
    post: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
  ) {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const channel = (title: string) =>
      db.telegramChannel.create({ data: { workspaceId, title } });
    const [source, target] = [await channel('Source'), await channel('Target')];
    const scope = { workspaceId, telegramChannelId: source.id };
    const group = await db.postGroup.create({
      data: {
        ...scope,
        title: 'Synthetic group',
        createdByMemberId: member.id,
      },
    });
    const managed = (
      title: string,
      data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    ) =>
      db.telegramManagedPost.create({
        data: {
          ...scope,
          title,
          text: title,
          assignedMemberId: member.id,
          groupId: group.id,
          status: 'DRAFT',
          ...data,
        },
      });
    const plain = await managed('Plain post', { groupPosition: 1 });
    const soldPost = await managed('Sold post', { groupPosition: 2, ...post });
    const message = await db.telegramPost.create({
      data: { ...scope, telegramMessageId: '777001', postDate: new Date() },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Synthetic advertiser',
        settlementCurrency: 'UAH',
        status: 'CONFIRMED',
      },
    });
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        ...scope,
        telegramAdSaleId: sale.id,
        managedPostId: soldPost.id,
        telegramPostId: message.id,
        scheduledAt: new Date('2026-12-03T10:00:00.000Z'),
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 10,
        minimumPrice: 0,
        agreedPrice: 10,
        currency: 'UAH',
        ...sold,
      },
    });
    const cancelScheduledManagedPost = jest.fn();
    const service = new TelegramManagedPostMoveService(
      db as never,
      {} as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      {} as never,
      { createManagedPostRevision: jest.fn() } as never,
      {
        normalizePostGroupNumbering: jest.fn(),
        postGroupForWorkspace: jest.fn(),
      } as never,
      { cancelScheduledManagedPost } as never,
      {} as never,
    );
    const dto = { targetTelegramChannelId: target.id };
    return {
      source,
      target,
      soldPost,
      message,
      placement,
      cancelScheduledManagedPost,
      move: () => service.moveManagedPost(userId, source.id, soldPost.id, dto),
      moveGroup: () => service.movePostGroup(userId, group.id, dto),
      posts: () =>
        db.telegramManagedPost.findMany({
          where: { id: { in: [plain.id, soldPost.id] } },
          orderBy: { groupPosition: 'asc' },
        }),
      stored: () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
    };
  }

  it.each([
    ['RESERVED', 'DRAFT'],
    ['SCHEDULED', 'SCHEDULED'],
    ['PUBLISHED', 'PUBLISHED'],
  ] as const)(
    'refuses to move the post of a %s ad and touches nothing',
    async (status, postStatus) => {
      const { cancelScheduledManagedPost, move, placement, posts, stored } =
        await world(
          { status },
          { status: postStatus, scheduledAt: new Date('2026-12-03T10:00:00Z') },
        );
      const before = await posts();
      await expect(move()).rejects.toThrow(ConflictException);
      expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
      expect(await posts()).toEqual(before);
      expect(await stored()).toEqual(placement);
    },
  );

  it('refuses a group with such a post before the first post moves', async () => {
    const { moveGroup, posts } = await world({ status: 'RESERVED' });
    const before = await posts();
    await expect(moveGroup()).rejects.toThrow(/Sold post.*ad sale/);
    expect(await posts()).toEqual(before);
  });

  it.each([
    ['COMPLETED', { status: 'COMPLETED' }],
    ['CANCELLED', { status: 'CANCELLED' }],
    ['MISSED', { status: 'MISSED' }],
    ['deleted', { status: 'PUBLISHED', deletedAt: new Date() }],
  ] as const)(
    'moves the post of a finished ad (%s), which keeps its message only',
    async (_name, sold) => {
      const { message, move, posts, stored, target } = await world(sold);
      await move();
      expect((await posts()).map((post) => post.telegramChannelId)).toContain(
        target.id,
      );
      expect(await stored()).toMatchObject({
        status: sold.status,
        managedPostId: null,
        telegramPostId: message.id,
      });
    },
  );

  it('moves a post that an old link still ties to another channel', async () => {
    const { move, soldPost, placement, source, target } = await world({
      status: 'SCHEDULED',
    });
    // As it was before the refusal: the ad was sold for the target channel.
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { telegramChannelId: target.id },
    });
    await move();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: soldPost.id },
      }),
    ).toMatchObject({ telegramChannelId: target.id });
    expect(source.id).not.toBe(target.id);
  });
});
