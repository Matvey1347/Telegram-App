import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostLinksService } from './telegram-managed-post-links.service';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import {
  assertReplaceable,
  type ReplacementPost,
} from './telegram-managed-post-replacement-preflight';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';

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
  async function world(
    old: PostData = {},
    sendStatus?: string,
    startedAt = new Date(),
  ) {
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
          startedAt,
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
    const links = new TelegramManagedPostLinksService(
      db as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      {} as never,
      new TelegramManagedPostRevisionStore(db as never),
      {} as never,
      { attachManagedPostIcons: (posts: unknown) => posts } as never,
      {} as never,
      {} as never,
    );
    const publishManagedPost = jest.fn();
    const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
      db as never,
      { publishManagedPost } as never,
      new TelegramManagedPostSendJournalService(db as never),
      {} as never,
    );
    return {
      publishManagedPost,
      /** Puts the post into a running folder VP; returns its delivery. */
      inFolder: async () => {
        const at = post.scheduledAt!;
        const folder = await db.mutualPromotionFolder.create({
          data: {
            workspaceId,
            title: 'VP',
            status: 'ACTIVE',
            startsAt: at,
            endsAt: new Date(Date.now() + 3_600_000),
            createdByUserId: userId,
          },
        });
        const link = await db.telegramInviteLink.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            name: 'VP',
            url: `https://t.me/+${post.id}`,
          },
        });
        const participant = await db.mutualPromotionFolderParticipant.create({
          data: {
            workspaceId,
            folderId: folder.id,
            telegramChannelId: channel.id,
            inviteLinkId: link.id,
            role: 'PUBLISHER',
            inviteLinkMode: 'REUSABLE',
          },
        });
        const folderPost = await db.mutualPromotionFolderPost.create({
          data: {
            workspaceId,
            folderId: folder.id,
            title: 'VP',
            scheduledAt: at,
            position: 0,
          },
        });
        const { id } = await db.mutualPromotionPostDelivery.create({
          data: {
            workspaceId,
            folderPostId: folderPost.id,
            participantId: participant.id,
            telegramChannelId: channel.id,
            managedPostId: post.id,
          },
        });
        return () =>
          db.mutualPromotionPostDelivery.findUniqueOrThrow({
            where: { id },
            include: { folderPost: { include: { folder: true } } },
          });
      },
      clearJournal: () =>
        db.telegramManagedPostSendOperation.deleteMany({
          where: { postId: post.id },
        }),
      sendCheck: () => links.managedPostSendCheck(userId, channel.id, post.id),
      confirmAbsent: () =>
        links.confirmManagedPostNotPublished(userId, channel.id, post.id),
      dispatch: () =>
        dispatcher.dispatch({
          id: post.id,
          workspaceId,
          telegramChannelId: channel.id,
        }),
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
      remove: (
        options: Parameters<typeof moves.deleteManagedPost>[3] = {
          onlySettled: true,
        },
      ) => moves.deleteManagedPost(userId, channel.id, post.id, options),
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
      // #287: a VP save, a pending VP publication, a taken back one, an ad.
      for (const options of [
        { onlyUnpublished: true },
        { onlyUnpublished: true, rollback: true },
      ])
        await expect(remove(options)).rejects.toMatchObject(refusal);
      expect(await left()).toEqual({ posts: 1, journal: 1 });
    },
  );

  // #287: no automatic check runs for these, so nobody waits 24 hours for one.
  it.each<[string, PostData]>([
    ['published by hand', { scheduledAt: null }],
    ['a draft again', { status: 'DRAFT', scheduledAt: null }],
    [
      'a draft with a check left from its schedule',
      { status: 'DRAFT', deliveryNextAttemptAt: new Date(Date.now() - 1000) },
    ],
  ])('asks a person soon about a post that is %s', async (_name, old) => {
    const minutesAgo = (count: number) => new Date(Date.now() - count * 60_000);
    const fresh = await world(old, 'STARTED', minutesAgo(5));
    await expect(fresh.sendCheck()).resolves.toEqual({
      unconfirmed: true,
      checksStopped: false,
    });
    await expect(fresh.confirmAbsent()).rejects.toMatchObject(
      refused('TELEGRAM_POST_SEND_UNCONFIRMED'),
    );

    const settled = await world(old, 'UNKNOWN', minutesAgo(20));
    await expect(settled.sendCheck()).resolves.toEqual({
      unconfirmed: true,
      checksStopped: true,
    });
    await expect(settled.check()).rejects.toMatchObject(
      refused('TELEGRAM_POST_SEND_CHECKS_STOPPED'),
    );
    await settled.confirmAbsent();
    await expect(settled.sendCheck()).resolves.toEqual({
      unconfirmed: false,
      checksStopped: false,
    });
    await settled.remove({ onlyUnpublished: true });
    expect(await settled.left()).toEqual({ posts: 0, journal: 0 });
  });

  const dayAgo = () => new Date(Date.now() - 25 * 3_600_000);
  it('asks to check the channel once the checks stopped, then lets the post go', async () => {
    const {
      check,
      confirmAbsent,
      dispatch,
      publishManagedPost,
      remove,
      left,
      sendCheck,
    } = await world(
      {
        scheduledAt: dayAgo(),
        telegramRemoteStatus: 'UNKNOWN',
        // "Publish now" and a retry by hand store their own error text.
        lastError:
          'Telegram send outcome is unknown; reconcile before retrying.',
      },
      'UNKNOWN',
      dayAgo(),
    );
    await expect(sendCheck()).resolves.toMatchObject({ checksStopped: true });
    const refusal = refused('TELEGRAM_POST_SEND_CHECKS_STOPPED');
    await expect(check()).rejects.toMatchObject({ status: 409, ...refusal });
    await expect(remove()).rejects.toMatchObject(refusal);

    await expect(confirmAbsent()).resolves.toMatchObject({
      status: 'FAILED',
      telegramRemoteStatus: 'NONE',
      lastError: null,
    });
    await expect(sendCheck()).resolves.toMatchObject({ checksStopped: false });
    // The confirmation is not a retry: nothing sends the post again by itself.
    await expect(dispatch()).rejects.toThrow('permanently rejected');
    expect(publishManagedPost).not.toHaveBeenCalled();

    await expect(check()).resolves.toBeUndefined();
    await remove();
    expect(await left()).toEqual({ posts: 0, journal: 0 });
  });

  // #287: "Publish now" clears the journal first; a failed one must not let the
  // folder VP send the post by itself and make a duplicate.
  it('leaves a folder VP post to a person once it was confirmed absent', async () => {
    const post = await world({ scheduledAt: dayAgo() }, 'UNKNOWN', dayAgo());
    const delivery = await post.inFolder();
    await post.confirmAbsent();
    expect(await delivery()).toMatchObject({
      status: 'FAILED',
      stoppedAt: expect.any(Date) as unknown,
      lastError: expect.stringContaining('Publish it by hand') as unknown,
      folderPost: { folder: { status: 'ACTIVE' } },
    });
    await post.clearJournal();
    await expect(post.dispatch()).resolves.toBe(false);
    expect(post.publishManagedPost).not.toHaveBeenCalled();
  });

  it.each<[string, PostData, Date, string]>([
    [
      'the checks still run',
      { deliveryNextAttemptAt: new Date(Date.now() + 60_000) },
      new Date(),
      'TELEGRAM_POST_SEND_UNCONFIRMED',
    ],
    [
      'one more check is due',
      { deliveryNextAttemptAt: new Date() },
      dayAgo(),
      'TELEGRAM_POST_SEND_UNCONFIRMED',
    ],
    [
      'Telegram accepted a part of it',
      { telegramMessageIds: ['7'] },
      dayAgo(),
      'TELEGRAM_POST_RECOVERY_CHANGED',
    ],
  ])(
    'does not take the word that the post is absent while %s',
    async (_name, old, startedAt, code) => {
      const { confirmAbsent, left, check } = await world(
        old,
        'UNKNOWN',
        startedAt,
      );
      await expect(confirmAbsent()).rejects.toMatchObject(refused(code));
      await expect(check()).rejects.toMatchObject({ status: 409 });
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
