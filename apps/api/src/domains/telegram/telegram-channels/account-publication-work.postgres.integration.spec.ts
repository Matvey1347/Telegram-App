import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { UNRESOLVED_POST_LINKS_MESSAGE } from './telegram-posts.errors';
import {
  PUBLICATION_CLEARANCE_MS,
  PublishingInviteReaders,
} from './publishing-invite-readers';

/** Which stored deadlines stop invite-link reads. Real PostgreSQL, no Telegram. */
const connection = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connection ? describe : describe.skip;

const NOW = Date.parse('2026-12-26T23:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000);
const CLEARANCE = PUBLICATION_CLEARANCE_MS / 60_000;

integration('publication work ahead of a link read (PostgreSQL)', () => {
  let db: PrismaClient;
  let userId: string;
  const nonce = randomUUID();
  const places: Record<
    'main' | 'other' | 'foreign',
    {
      workspaceId: string;
      memberId: string;
      channelId: string;
      account: string;
    }
  > = {} as never;

  async function place(telegramUserId: string) {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: `links-${randomUUID()}` },
    });
    const { id: memberId } = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    const { id: channelId } = await db.telegramChannel.create({
      data: { workspaceId, assignedMemberId: memberId, title: 'Fixture' },
    });
    const { id: account } = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        telegramUserId,
        label: 'Fixture',
        apiId: '1',
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
      },
    });
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId,
        sourceId: account,
        sourceType: 'MTPROTO',
      },
    });
    return { workspaceId, memberId, channelId, account };
  }

  beforeAll(async () => {
    const target = new URL(connection!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Tests require a disposable localhost database');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connection! }),
    });
    userId = (
      await db.user.create({
        data: {
          email: `links-${nonce}@example.invalid`,
          name: 'Links fixture',
          passwordHash: 'unused',
        },
      })
    ).id;
    places.main = await place(`same-${nonce}`);
    places.other = await place(`same-${nonce}`);
    places.foreign = await place(`foreign-${nonce}`);
  });

  afterAll(async () => {
    await db.workspace.deleteMany({
      where: {
        id: { in: Object.values(places).map((row) => row.workspaceId) },
      },
    });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  afterEach(async () => {
    const workspaceId = {
      in: Object.values(places).map((row) => row.workspaceId),
    };
    await db.telegramPostBatch.deleteMany({ where: { workspaceId } });
    await db.telegramAdSale.deleteMany({ where: { workspaceId } });
    await db.mutualPromotionFolder.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.scheduledTaskLease.deleteMany({
      where: { lockKey: { endsWith: nonce } },
    });
  });

  const blocked = () =>
    new PublishingInviteReaders(db, () => NOW).blockedBy(places.main.account);
  const post = (
    data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput>,
    where: keyof typeof places = 'main',
  ) =>
    db.telegramManagedPost.create({
      data: {
        workspaceId: places[where].workspaceId,
        telegramChannelId: places[where].channelId,
        assignedMemberId: places[where].memberId,
        title: 'Fixture',
        ...data,
      },
    });

  it('lets a read start when nothing is ahead', async () => {
    await expect(blocked()).resolves.toBeNull();
  });

  it.each<[string, Partial<Prisma.TelegramManagedPostUncheckedCreateInput>]>([
    ['a scheduled post', { status: 'SCHEDULED', scheduledAt: at(CLEARANCE) }],
    [
      'a post accepted long ago that is still ours to send',
      { status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt: at(-300) },
    ],
    [
      'a failed post waiting for its retry',
      {
        status: 'FAILED',
        scheduleMode: 'LOCAL',
        scheduledAt: at(-60),
        deliveryAttemptCount: 1,
        deliveryNextAttemptAt: at(1),
      },
    ],
    [
      'an old post still being published',
      {
        status: 'PUBLISHING',
        scheduleMode: 'LOCAL',
        scheduledAt: at(-300),
        deliveryClaimExpiresAt: at(-200),
      },
    ],
    [
      'a post being moved to a near time',
      {
        status: 'SCHEDULED',
        scheduledAt: at(600),
        scheduleTargetAt: at(30),
        scheduleCheckAt: at(600),
      },
    ],
    [
      'a move about to be checked in Telegram',
      {
        status: 'SCHEDULED',
        scheduledAt: at(600),
        scheduleTargetAt: at(900),
        scheduleCheckAt: at(5),
      },
    ],
    [
      'a published post due for removal',
      {
        status: 'PUBLISHED',
        publishedAt: at(-1440),
        deleteAt: at(60),
        telegramRemoteStatus: 'PUBLISHED',
      },
    ],
  ])('waits for %s', async (_name, data) => {
    await post(data);
    await expect(blocked()).resolves.toBe('a publication is due soon');
  });

  it.each<[string, Partial<Prisma.TelegramManagedPostUncheckedCreateInput>]>([
    [
      'a post after the clearance',
      { status: 'SCHEDULED', scheduledAt: at(CLEARANCE + 1) },
    ],
    [
      'an overdue native schedule, which Telegram sends itself',
      {
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        scheduledAt: at(-300),
      },
    ],
    [
      'a failure without a next attempt',
      { status: 'FAILED', scheduledAt: at(-300), deliveryAttemptCount: 5 },
    ],
    [
      'an already removed post',
      {
        status: 'PUBLISHED',
        deleteAt: at(-60),
        telegramRemoteStatus: 'AUTO_DELETED',
      },
    ],
    ['a draft', { status: 'DRAFT', scheduledAt: at(10) }],
  ])('does not wait for %s', async (_name, data) => {
    await post(data);
    await expect(blocked()).resolves.toBeNull();
  });

  describe('a post whose link target is not published', () => {
    const stuck = {
      status: 'FAILED',
      scheduleMode: 'LOCAL',
      scheduledAt: at(-300),
      deliveryAttemptCount: 20,
      deliveryNextAttemptAt: at(10),
      lastError: `${UNRESOLVED_POST_LINKS_MESSAGE}: "Target" is not published.`,
    } as const;

    it('closes reads only near its next attempt', async () => {
      const { id } = await post(stuck);
      await expect(blocked()).resolves.toBeNull();
      // Two minutes ahead, and an attempt that is due but has not run yet.
      for (const minutes of [2, -5]) {
        await db.telegramManagedPost.update({
          where: { id },
          data: { deliveryNextAttemptAt: at(minutes) },
        });
        await expect(blocked()).resolves.toBe('a publication is due soon');
      }
    });

    it('ends a running read a minute before the attempt', async () => {
      const { id } = await post(stuck);
      let now = NOW;
      const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
      const { account } = places.main;
      const readers = new PublishingInviteReaders(db, () => now);
      await expect(readers.blockedBy(account)).resolves.toBeNull();
      const { carefulRead } = readers.readOptions({ id: account });
      now = at(9).getTime() - 1;
      expect(carefulRead?.stoppedBy()).toBeNull();
      expect(warn).not.toHaveBeenCalled();
      now = at(9).getTime();
      expect(carefulRead?.stoppedBy()).toBeInstanceOf(Error);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(id));
      warn.mockRestore();
      // The attempt failed again: the next read is allowed until the next one.
      now = at(11).getTime();
      await db.telegramManagedPost.update({
        where: { id },
        data: { deliveryNextAttemptAt: at(25) },
      });
      await expect(readers.blockedBy(account)).resolves.toBeNull();
      expect(carefulRead?.stoppedBy()).toBeNull();
    });

    it.each<[string, Partial<Prisma.TelegramManagedPostUncheckedCreateInput>]>([
      ['another error', { lastError: 'Telegram request timed out' }],
      ['no recorded error', { lastError: null }],
      ['accepted messages', { telegramMessageIds: ['7'] }],
      ['a live claim', { deliveryClaimOwner: 'worker' }],
      ['a send within the last half hour', { scheduledAt: at(-20) }],
    ])(
      'still closes reads for the whole clearance with %s',
      async (_n, data) => {
        await post({ ...stuck, ...data });
        await expect(blocked()).resolves.toBe('a publication is due soon');
      },
    );

    it('still closes reads once a send was recorded', async () => {
      const { workspaceId, channelId, account } = places.main;
      const { id: postId } = await post(stuck);
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId,
          workspaceId,
          channelId,
          sourceType: 'MTPROTO',
          sourceId: account,
          ordinal: 0,
          payloadHash: 'x',
        },
      });
      await expect(blocked()).resolves.toBe('a publication is due soon');
    });

    it('does not hide another retry behind it', async () => {
      await post(stuck);
      const other = await post({ ...stuck, lastError: 'Bad Gateway' });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
      await expect(blocked()).resolves.toBe('a publication is due soon');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(other.id));
      warn.mockRestore();
    });
  });

  it('sees posts of the same Telegram account in another workspace only', async () => {
    const soon = { status: 'SCHEDULED', scheduledAt: at(10) } as const;
    await post(soon, 'foreign');
    await expect(blocked()).resolves.toBeNull();
    await post(soon, 'other');
    await expect(blocked()).resolves.toBe('a publication is due soon');
  });

  it('waits for a bulk post retry or removal', async () => {
    const { workspaceId, memberId, channelId } = places.main;
    const managed = await post({ status: 'PUBLISHED' });
    const batch = await db.telegramPostBatch.create({
      data: { workspaceId, createdByMemberId: memberId, title: 'Fixture' },
    });
    const batchPost = await db.telegramPostBatchPost.create({
      data: { workspaceId, batchId: batch.id, position: 0, title: 'Fixture' },
    });
    const delivery = await db.telegramPostBatchDelivery.create({
      data: {
        workspaceId,
        batchId: batch.id,
        batchPostId: batchPost.id,
        telegramChannelId: channelId,
        managedPostId: managed.id,
        action: 'SCHEDULE',
        scheduledAt: at(-600),
        status: 'PUBLISHED',
      },
    });
    await expect(blocked()).resolves.toBeNull();
    for (const data of [
      { status: 'PUBLISHED', deleteAt: at(10) },
      { status: 'DELETE_FAILED', deleteAt: at(-10), nextAttemptAt: at(10) },
      { status: 'FAILED', deleteAt: null, nextAttemptAt: at(10) },
    ] as const) {
      await db.telegramPostBatchDelivery.update({
        where: { id: delivery.id },
        data,
      });
      await expect(blocked()).resolves.toBe('a publication is due soon');
    }
  });

  it('waits for an advertising post due for removal', async () => {
    const { workspaceId, channelId } = places.main;
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Fixture',
        settlementCurrency: 'UAH',
      },
    });
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        scheduledAt: at(-1440),
        timezone: 'UTC',
        pricingMode: 'FIXED',
        expectedViews: 1,
        recommendedPrice: 1,
        minimumPrice: 1,
        agreedPrice: 1,
        currency: 'UAH',
        status: 'PUBLISHED',
        plannedDeleteAt: at(60),
      },
    });
    await expect(blocked()).resolves.toBe('a publication is due soon');
    await db.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: { deletedAt: at(-1) },
    });
    await expect(blocked()).resolves.toBeNull();
  });

  it('waits for a folder promotion about to finish', async () => {
    const { workspaceId } = places.main;
    const folder = await db.mutualPromotionFolder.create({
      data: {
        workspaceId,
        title: 'Fixture',
        startsAt: at(-1440),
        endsAt: at(30),
        createdByUserId: userId,
      },
    });
    await db.mutualPromotionWorkItem.create({
      data: {
        workspaceId,
        folderId: folder.id,
        kind: 'FINISH_FOLDER',
        idempotencyKey: randomUUID(),
        dueAt: at(30),
        nextAttemptAt: at(30),
      },
    });
    await expect(blocked()).resolves.toBe('a publication is due soon');
  });

  it('shares one nightly request limit between runs at the same moment', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, run) =>
        new PublishingInviteReaders(db, () => NOW).blockedBy(
          places[run % 2 ? 'main' : 'other'].account,
        ),
      ),
    );
    const granted = results.filter((reason) => reason === null).length;
    const row = await db.scheduledTaskLease.findFirstOrThrow({
      where: { lockKey: { contains: 'requests', endsWith: `same-${nonce}` } },
    });
    expect(Number(row.ownerId)).toBe(granted * 100);
    expect(granted).toBeLessThanOrEqual(8);
  });

  it('stores a rate limit for later runs of the same night', async () => {
    const first = new PublishingInviteReaders(db, () => NOW);
    await first.observe(places.main.account, 'FLOOD_WAIT_45: refused');
    // As another process would: nothing is remembered but the row.
    const restarted = new PublishingInviteReaders(
      Object.create(db) as PrismaClient,
      () => NOW,
    );
    await expect(restarted.blockedBy(places.main.account)).resolves.toContain(
      'until the next night',
    );
    await expect(
      new PublishingInviteReaders(db, () => NOW + 86_400_000).blockedBy(
        places.main.account,
      ),
    ).resolves.toBeNull();
  });
});
