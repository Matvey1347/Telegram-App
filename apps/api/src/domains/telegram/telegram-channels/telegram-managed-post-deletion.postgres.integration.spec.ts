import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

/**
 * Task 319: deleting a post whose send outcome is unclear must first reconcile
 * with Telegram. Real PostgreSQL, mocked Telegram (the reconciliation seam).
 * Claims, ScheduleAdmission and transport are not exercised or changed.
 */
const connection = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connection ? describe : describe.skip;

integration('uncertain-send reconciliation before delete (PostgreSQL)', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  let userId: string;
  let sourceId: string;
  let memberId: string;
  const verify = jest.fn();

  beforeAll(async () => {
    const target = new URL(connection!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Tests require a disposable localhost database');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connection! }),
    });
    await db.$connect();
    const nonce = randomUUID();
    const user = await db.user.create({
      data: {
        email: `del319-${nonce}@example.invalid`,
        name: 'Deletion fixture',
        passwordHash: 'unused',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({
      data: { name: `del319-${nonce}` },
    });
    workspaceId = workspace.id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    memberId = member.id;
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        assignedMemberId: member.id,
        title: 'Fixture channel',
        telegramChatId: '-1001234000319',
      },
    });
    channelId = channel.id;
    sourceId = (
      await db.telegramBotIntegration.create({
        data: { workspaceId, label: 'Fixture actor' },
      })
    ).id;
  });

  afterAll(async () => {
    if (workspaceId)
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    await db?.$disconnect();
  });

  beforeEach(() => verify.mockReset());

  const service = () =>
    new TelegramManagedPostDeletionService(
      db as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      new TelegramManagedPostRevisionStore(db as never),
      { findOne: () => Promise.resolve({}) } as never,
      { normalizePostGroupNumbering: jest.fn() } as never,
      { cancelScheduledManagedPost: jest.fn() } as never,
      { verifyManagedPostTelegramId: verify } as never,
    );

  async function createPost(
    status: 'FAILED' | 'PUBLISHED',
    sendStatus?: 'STARTED' | 'UNKNOWN',
  ) {
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title: `post-${randomUUID()}`,
        text: 'fixture',
        status,
      },
    });
    if (sendStatus)
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId: post.id,
          workspaceId,
          channelId,
          sourceType: 'BOT',
          sourceId,
          ordinal: 0,
          payloadHash: 'fixture-hash',
          status: sendStatus,
        },
      });
    return post;
  }

  const remove = (postId: string) =>
    service().deleteManagedPostsBatch(userId, channelId, { postIds: [postId] });
  const postExists = async (id: string) =>
    (await db.telegramManagedPost.count({ where: { id } })) === 1;
  const sendOps = (postId: string) =>
    db.telegramManagedPostSendOperation.findMany({ where: { postId } });

  /** Telegram confirms the message: reconciliation marks the post published. */
  const confirmPublished = (postId: string) =>
    verify.mockImplementation(async () => {
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: { status: 'PUBLISHED' },
      });
      return { status: 'PUBLISHED', telegramIdVerificationStatus: 'VERIFIED' };
    });

  it.each(['STARTED', 'UNKNOWN'] as const)(
    'deletes a post with a %s send once Telegram confirms it, with its journal',
    async (sendStatus) => {
      const post = await createPost('FAILED', sendStatus);
      confirmPublished(post.id);
      const result = await remove(post.id);
      expect(result.results[0].action).toBe('DELETED');
      expect(verify).toHaveBeenCalledWith(userId, channelId, post.id, true);
      expect(await postExists(post.id)).toBe(false);
      expect(await sendOps(post.id)).toHaveLength(0);
    },
  );

  it.each([
    [
      'unverified result',
      { status: 'FAILED', telegramIdVerificationStatus: 'UNVERIFIED' },
    ],
    ['Telegram check error', new Error('MTProto down')],
  ] as const)(
    'keeps the post and its send journal on %s',
    async (_name, outcome) => {
      const post = await createPost('FAILED', 'UNKNOWN');
      verify.mockImplementation(() =>
        outcome instanceof Error
          ? Promise.reject(outcome)
          : Promise.resolve(outcome),
      );
      const result = await remove(post.id);
      expect(result.results[0].action).toBe('SKIPPED');
      expect(await postExists(post.id)).toBe(true);
      const ops = await sendOps(post.id);
      expect(ops).toHaveLength(1);
      expect(ops[0].status).toBe('UNKNOWN');
    },
  );

  it('deletes a FAILED post without sends without asking Telegram', async () => {
    const post = await createPost('FAILED');
    const result = await remove(post.id);
    expect(result.results[0].action).toBe('DELETED');
    expect(verify).not.toHaveBeenCalled();
    expect(await postExists(post.id)).toBe(false);
  });

  it('does not touch a neighbouring post with an unclear send', async () => {
    const plain = await createPost('FAILED');
    const unclear = await createPost('FAILED', 'STARTED');
    verify.mockResolvedValue({
      status: 'FAILED',
      telegramIdVerificationStatus: 'UNVERIFIED',
    });
    const result = await service().deleteManagedPostsBatch(userId, channelId, {
      postIds: [plain.id, unclear.id],
    });
    expect(result.results.map((r) => r.action)).toEqual(['DELETED', 'SKIPPED']);
    expect(await postExists(plain.id)).toBe(false);
    expect(await postExists(unclear.id)).toBe(true);
    expect(await sendOps(unclear.id)).toHaveLength(1);
  });

  it('keeps a live post of an active VP plan until the plan ends', async () => {
    const post = await createPost('PUBLISHED');
    await db.telegramManagedPost.update({
      where: { id: post.id },
      data: { telegramMessageIds: ['41'] },
    });
    const plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'OWN_CHANNELS',
        status: 'ACTIVE',
        title: 'Deal',
        createdByUserId: userId,
        targets: [],
        publicationPost: {},
        placementPostIds: [
          { telegramChannelId: channelId, managedPostId: post.id },
        ],
        scheduledAt: new Date(),
      },
    });
    const refused = await remove(post.id);
    expect(refused.results[0]).toMatchObject({ action: 'SKIPPED' });
    await db.crossPromotionPlan.update({
      where: { id: plan.id },
      data: { status: 'COMPLETED' },
    });
    const deleted = await remove(post.id);
    expect(deleted.results[0]).toMatchObject({ action: 'DELETED' });
  });
});
