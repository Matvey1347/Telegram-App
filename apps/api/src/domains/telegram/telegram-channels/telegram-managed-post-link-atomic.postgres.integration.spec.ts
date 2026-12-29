import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';

// Explicit opt-in only: a localhost PostgreSQL, never deployment configuration.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Post + placement link atomicity with real PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let sourceKey: string;
  let channelId: string;
  let memberId: string;
  let planId: string;
  let service: TelegramManagedPostCommandService;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Requires an explicitly configured localhost database');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  beforeEach(async () => {
    const id = randomUUID();
    sourceKey = `link-atomic:${id}`;
    const user = await db.user.create({
      data: {
        email: `link-atomic-${id}@example.invalid`,
        name: 'Link atomic fixture',
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    workspaceId = (
      await db.workspace.create({ data: { name: `Link atomic ${id}` } })
    ).id;
    memberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId: user.id, role: 'admin' },
      })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Isolated test channel',
          autoSyncEnabled: false,
          assignedMemberId: memberId,
        },
      })
    ).id;
    planId = (
      await db.crossPromotionPlan.create({
        data: {
          workspaceId,
          kind: 'OWN_CHANNELS',
          title: 'Fixture plan',
          targets: [],
          publicationPost: {},
          scheduledAt: new Date(Date.now() + 3_600_000),
          createdByUserId: user.id,
        },
      })
    ).id;
    service = new TelegramManagedPostCommandService(
      db as never,
      {
        resolveAssignedMemberId: () =>
          Promise.resolve({ workspaceId, assignedMemberId: memberId }),
      } as never,
      {} as never,
      { findOne: () => Promise.resolve({ id: channelId }) } as never,
      {
        attachManagedPostIcons: (posts: unknown[]) => Promise.resolve(posts),
      } as never,
      {} as never,
      {} as never,
      { persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }) } as never,
      { createManagedPostRevision: () => Promise.resolve() } as never,
    );
  });

  afterEach(async () => {
    if (workspaceId) {
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
    }
    if (userId) await db.user.delete({ where: { id: userId } });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const posts = () =>
    db.telegramManagedPost.findMany({ where: { workspaceId } });
  const links = async () =>
    (await db.crossPromotionPlan.findUniqueOrThrow({ where: { id: planId } }))
      .placementPostIds;

  it('rolls the draft and the earlier link write back, and the retry leaves one linked post', async () => {
    const create = (fail: boolean) =>
      service.createManagedPost(
        userId,
        channelId,
        { title: 'Post' },
        {
          sourceKey,
          onCreated: async (tx, postId) => {
            await tx.crossPromotionPlan.update({
              where: { id: planId },
              data: { placementPostIds: [{ managedPostId: postId }] },
            });
            if (fail) throw new Error('link failed after write');
          },
        },
      );

    await expect(create(true)).rejects.toThrow('link failed after write');
    expect(await posts()).toEqual([]);
    expect(await links()).toEqual([]);

    const first = await create(false);
    const repeat = await create(false);
    const rows = await posts();
    expect(rows).toHaveLength(1);
    expect(repeat.id).toBe(first.id);
    expect(await links()).toEqual([{ managedPostId: first.id }]);
  });
});
