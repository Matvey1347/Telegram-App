import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { randomUUID } from 'node:crypto';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';
import type { UpdateTelegramManagedPostDto } from './dto';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Guarded managed draft PATCH with PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let postId: string;
  let updatedAt: Date;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Guarded PATCH tests require a localhost database');
    }
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  beforeEach(async () => {
    const user = await db.user.create({
      data: {
        email: `draft-patch-${randomUUID()}@example.invalid`,
        name: 'Guarded draft PATCH fixture',
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({
      data: { name: 'Guarded draft PATCH' },
    });
    workspaceId = workspace.id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Isolated test channel',
        assignedMemberId: member.id,
      },
    });
    channelId = channel.id;
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: member.id,
        title: 'Draft fixture',
        text: 'Original draft text',
      },
    });
    postId = post.id;
    updatedAt = post.updatedAt;
  });

  afterEach(async () => {
    if (postId)
      await db.telegramManagedPost.deleteMany({
        where: { id: postId, workspaceId },
      });
    if (workspaceId)
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => db?.$disconnect());

  function patch(
    data: UpdateTelegramManagedPostDto,
    afterRead?: () => Promise<unknown>,
  ) {
    const client = db.$extends({
      query: {
        telegramManagedPost: {
          async findFirst({ args, query }) {
            const post = await query(args);
            if (post?.id === postId) await afterRead?.();
            return post;
          },
        },
      },
    });
    const service = createTelegramChannelsTestHarness(
      client as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue(workspaceId);
    return service.updateManagedPost(userId, channelId, postId, data);
  }

  function guardedPatch() {
    return {
      text: 'Replacement text',
      draftPrecondition: {
        status: 'DRAFT' as const,
        updatedAt: updatedAt.toISOString(),
      },
    };
  }

  it('updates the exact draft revision and rejects reuse of a stale revision', async () => {
    await expect(patch(guardedPatch())).resolves.toMatchObject({
      status: 'DRAFT',
      text: 'Replacement text',
      scheduledAt: null,
    });
    await expect(
      patch({ ...guardedPatch(), text: 'Stale text' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      db.telegramManagedPostRevision.count({
        where: { telegramManagedPostId: postId },
      }),
    ).resolves.toBe(1);
  });

  const concurrentChanges: Array<
    [string, Prisma.TelegramManagedPostUpdateInput]
  > = [
    [
      'scheduling',
      {
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        scheduledAt: new Date('2030-01-01T10:00:00Z'),
      },
    ],
    [
      'editing',
      { text: 'Newer draft text', updatedAt: new Date('2029-01-01T10:00:00Z') },
    ],
  ];
  it.each(concurrentChanges)(
    'rejects concurrent %s and rolls back history',
    async (_change, data) => {
      await expect(
        patch(guardedPatch(), () =>
          db.telegramManagedPost.update({
            where: { id: postId },
            data,
          }),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
      ).resolves.toMatchObject({
        text: 'Original draft text',
        ...data,
      });
      await expect(
        db.telegramManagedPostRevision.count({
          where: { telegramManagedPostId: postId },
        }),
      ).resolves.toBe(0);
    },
  );

  it('rejects a draft whose group becomes protected without changing the post revision', async () => {
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    const group = await db.postGroup.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        createdByMemberId: post.assignedMemberId,
        title: 'Editorial group',
      },
    });
    ({ updatedAt } = await db.telegramManagedPost.update({
      where: { id: postId },
      data: { groupId: group.id },
    }));

    await expect(
      patch(guardedPatch(), () =>
        db.postGroup.update({
          where: { id: group.id },
          data: { isSystem: true, systemKey: 'ADVERTISE' },
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).resolves.toMatchObject({ text: 'Original draft text', updatedAt });
    await expect(
      db.telegramManagedPostRevision.count({
        where: { telegramManagedPostId: postId },
      }),
    ).resolves.toBe(0);
  });

  it('rejects the exact revision of a draft that holds a Bot Ads creative', async () => {
    const bot = await db.telegramBotIntegration.create({
      data: { workspaceId, label: 'Bot Ads fixture' },
    });
    const runtime = await db.telegramBotRuntimeInstance.create({
      data: {
        workspaceId,
        botIntegrationId: bot.id,
        environment: 'LOCAL',
        botTokenEncrypted: 'fixture',
        botTokenIv: 'fixture',
        botTokenAuthTag: 'fixture',
        botTokenMasked: 'fixture',
      },
    });
    try {
      await db.botAdLink.create({
        data: {
          id: randomUUID(),
          runtimeInstanceId: runtime.id,
          title: 'Bot Ads creative',
          telegramChannelId: channelId,
          managedPostId: postId,
        },
      });

      await expect(patch(guardedPatch())).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
      ).resolves.toMatchObject({ text: 'Original draft text', updatedAt });
    } finally {
      await db.telegramBotIntegration.delete({ where: { id: bot.id } });
    }
  });
});
