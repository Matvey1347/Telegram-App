import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import {
  assertReplaceable,
  type ReplacementPost,
} from './telegram-managed-post-replacement-preflight';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const slot = new Date('2027-01-15T10:00:00.000Z');
const refused = (code: string) => ({ response: { code } });

integration('Replacing a managed post (PostgreSQL)', () => {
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
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
    userId = (
      await db.user.create({
        data: {
          email: `replace-post-${randomUUID()}@example.invalid`,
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

  type PostData = Partial<Prisma.TelegramManagedPostUncheckedCreateInput>;

  /** The old post of a channel, with one journalled send when it has a status. */
  async function world(old: PostData = {}, sendStatus?: string) {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Synthetic channel' },
    });
    const managed = (data: PostData) =>
      db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          title: 'Partner post',
          text: 'Old text',
          assignedMemberId: member.id,
          status: 'FAILED',
          ...data,
        },
      });
    const post = await managed(old);
    if (sendStatus)
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId: post.id,
          workspaceId,
          channelId: channel.id,
          sourceType: 'BOT',
          sourceId: 'synthetic-bot',
          ordinal: 0,
          payloadHash: 'fixture',
          status: sendStatus,
          startedAt: new Date(),
        },
      });
    const moves = new TelegramManagedPostMoveService(
      db as never,
      {} as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      {} as never,
      new TelegramManagedPostRevisionStore(db as never),
      {} as never,
      {} as never,
      {} as never,
    );
    return {
      managed,
      check: (next: Partial<ReplacementPost> = {}) =>
        assertReplaceable(
          db as never,
          workspaceId,
          [post.id],
          [
            {
              telegramChannelId: channel.id,
              scheduledAt: slot,
              post: { text: 'New text' },
              ...next,
            },
          ],
        ),
      remove: () =>
        moves.deleteManagedPost(userId, channel.id, post.id, {
          onlySettled: true,
        }),
      left: async () => ({
        posts: await db.telegramManagedPost.count({ where: { id: post.id } }),
        journal: await db.telegramManagedPostSendOperation.count({
          where: { postId: post.id },
        }),
      }),
    };
  }

  it.each(['STARTED', 'UNKNOWN'])(
    'keeps the old post and its journal while its send is %s',
    async (status) => {
      const { check, remove, left } = await world({}, status);
      const refusal = refused('TELEGRAM_POST_SEND_UNCONFIRMED');
      await expect(check()).rejects.toMatchObject({ status: 409, ...refusal });
      await expect(remove()).rejects.toMatchObject(refusal);
      expect(await left()).toEqual({ posts: 1, journal: 1 });
    },
  );

  it('waits for a post that is being sent right now', async () => {
    const { check } = await world({ status: 'PUBLISHING' });
    await expect(check()).rejects.toMatchObject(
      refused('TELEGRAM_POST_SEND_UNCONFIRMED'),
    );
  });

  it.each<[string, PostData, string | undefined]>([
    ['was never sent', { status: 'DRAFT' }, undefined],
    ['was definitely refused', {}, 'BLOCKED'],
    [
      'was found in the channel after a lost answer',
      { status: 'PUBLISHED', telegramMessageIds: ['7'] },
      'UNKNOWN',
    ],
    [
      'was already removed from Telegram',
      { status: 'PUBLISHED', telegramRemoteStatus: 'AUTO_DELETED' },
      'UNKNOWN',
    ],
  ])('lets a post go that %s', async (_name, old, sendStatus) => {
    const { check, remove, left } = await world(old, sendStatus);
    await expect(check()).resolves.toBeUndefined();
    await remove();
    expect(await left()).toEqual({ posts: 0, journal: 0 });
  });

  it('refuses a new post without content or with a dead link', async () => {
    const { check } = await world();
    await expect(check({ post: { text: '  ' } })).rejects.toMatchObject(
      refused('TELEGRAM_POST_CONTENT_REQUIRED'),
    );
    await expect(
      check({ post: { text: '[link](tg-post:missing)' } }),
    ).rejects.toMatchObject(refused('TELEGRAM_POST_PUBLISH_FAILED'));
  });

  it('refuses media the new post could not be stored with', async () => {
    const { check } = await world();
    const photo = { kind: 'PHOTO', url: 'https://example.com/a.jpg' };
    const gif = { kind: 'ANIMATION', url: 'https://example.com/b.gif' };
    await expect(
      check({ post: { text: 'New text', mediaItems: [photo] } }),
    ).resolves.toBeUndefined();
    await expect(
      check({ post: { text: 'New text', mediaItems: [photo, gif] } }),
    ).rejects.toMatchObject(refused('TELEGRAM_POST_MEDIA_ALBUM_INVALID'));
    await expect(
      check({
        post: { text: 'New text', imageUrls: ['http://localhost/a.jpg'] },
      }),
    ).rejects.toMatchObject(refused('TELEGRAM_POST_MEDIA_URL_INVALID'));
  });

  it('refuses a time that already holds the same post, but not the replaced one', async () => {
    const scheduled = {
      status: 'SCHEDULED',
      scheduledAt: slot,
      text: 'New text',
    } as const;
    const { check, managed } = await world(scheduled);
    await expect(check()).resolves.toBeUndefined();
    await managed({ ...scheduled, text: 'Another ad' });
    await expect(check()).resolves.toBeUndefined();
    await managed(scheduled);
    await expect(check()).rejects.toMatchObject(
      refused('TELEGRAM_POST_SCHEDULE_DUPLICATE'),
    );
    // Publishing at once takes no scheduled time.
    await expect(check({ scheduledAt: undefined })).resolves.toBeUndefined();
  });
});
