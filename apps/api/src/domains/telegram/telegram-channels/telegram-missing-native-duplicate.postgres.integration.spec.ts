import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { type Prisma, PrismaClient } from '@prisma/client';
import { Api } from 'telegram';
import { telegramCaptionIdentity } from '@api/telegram/shared/markup/telegram-caption-identity';
import { downloadTelegramPublishImage } from '@api/telegram/shared/mtproto/telegram-mtproto-publish-image';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramMissingNativeDuplicateService } from './telegram-missing-native-duplicate.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import { TelegramRemoteScheduledPostImportService } from './telegram-remote-scheduled-post-import.service';
import { lockScheduledMessages } from './telegram-scheduled-import-withdrawals';
import { postcard } from './testing/postcard-image.fixture';

jest.mock(
  '@api/telegram/shared/mtproto/telegram-mtproto-publish-image',
  () => ({ downloadTelegramPublishImage: jest.fn() }),
);

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const day = 86_400_000;
const storedPhoto = jest.mocked(downloadTelegramPublishImage);
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};
/** Telegram's reading of "**Fixture** [caption](url)". */
const caption = (url: string, ...extra: Api.TypeMessageEntity[]) =>
  telegramCaptionIdentity('Fixture caption', [
    new Api.MessageEntityBold({ offset: 0, length: 7 }),
    new Api.MessageEntityTextUrl({ offset: 8, length: 7, url }),
    ...extra,
  ]);

integration('Missing native duplicate with PostgreSQL', () => {
  let db: PrismaClient;
  const cleanup: Array<() => Promise<unknown>> = [];

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgresql:', 'postgres:'].includes(url.protocol)
    )
      throw new Error('Local database required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    await db.$connect();
  });
  afterEach(async () => {
    for (const run of cleanup.splice(0)) await run();
  });
  afterAll(() => db?.$disconnect());

  async function fixture() {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: 'Owner',
        passwordHash: 'fixture',
      },
    });
    const workspace = await db.workspace.create({
      data: { name: 'Missing native test', timezone: 'Europe/Kyiv' },
    });
    const workspaceId = workspace.id;
    cleanup.push(async () => {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    });
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId: user.id, role: 'owner' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        assignedMemberId: member.id,
        title: 'Fixture',
        telegramChatId: '512',
        autoSyncEnabled: false,
      },
    });
    const schedule = await db.telegramPublicationSchedule.create({
      data: {
        workspaceId,
        name: 'Organic schedule',
        channelAssignments: { create: { workspaceId, channelId: channel.id } },
        slots: { create: { title: 'Daily', time: '09:10', kind: 'CONTENT' } },
      },
      include: { slots: true },
    });
    const calendar = new TelegramPublicationSchedulesService(
      db as never,
      { resolveWorkspaceIdForUser: async () => workspaceId } as never,
      {} as never,
    );
    const occurrences = () =>
      calendar.occurrences(user.id, channel.id, {
        from: new Date(Date.now() + day).toISOString(),
        to: new Date(Date.now() + 4 * day).toISOString(),
      });
    const [target, neighbour] = await occurrences();
    const content = {
      text: '**Fixture** [caption](https://example.test/offer)',
      imageUrls: ['https://example.test/card.jpg'],
    };
    const common = {
      ...content,
      workspaceId,
      telegramChannelId: channel.id,
      assignedMemberId: member.id,
      title: 'Fixture caption',
      sourceType: 'MTPROTO' as const,
      sourceId: 'original',
      scheduleMode: 'TELEGRAM_NATIVE',
    };
    const stale = await db.telegramManagedPost.create({
      data: {
        ...common,
        status: 'SCHEDULED',
        telegramRemoteStatus: 'MISSING',
        telegramIdVerificationStatus: 'MISSING',
        telegramScheduledMessageIds: ['101'],
        scheduledAt: new Date(target.scheduledAt),
        publicationSlotId: schedule.slots[0].id,
      },
    });
    const publishedAt = new Date(Math.floor(Date.now() / 1000) * 1000 - day);
    const keeper = await db.telegramManagedPost.create({
      data: {
        ...common,
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: ['907'],
        publishedAt,
      },
    });
    const unrelated = await db.telegramManagedPost.create({
      data: {
        ...common,
        text: 'Another announcement',
        title: 'Another',
        status: 'SCHEDULED',
        telegramRemoteStatus: 'SCHEDULED',
        telegramScheduledMessageIds: ['102'],
        scheduledAt: new Date(neighbour.scheduledAt),
      },
    });
    const live = {
      id: '907',
      date: publishedAt.toISOString(),
      text: 'Fixture caption',
      html: '<b>Fixture</b> <a href="https://example.test/offer">caption</a>',
      hasMedia: true,
      mediaKind: 'MessageMediaPhoto',
      groupedId: null,
      hasReplyMarkup: false,
      cancellationIdentity: 'published-exact-photo',
      captionIdentity: caption('https://example.test/offer'),
    };
    const upload = await postcard({ quality: 95 });
    storedPhoto.mockResolvedValue({ buffer: upload } as never);
    const telegram = {
      live,
      // Telegram never returns the uploaded bytes, only its own encoding.
      photos: [{ messageId: '907', buffer: await postcard({ quality: 87 }) }],
      queue: [{ id: '102', text: 'Another announcement' }] as object[],
      history: {
        recentPublishedComplete: true,
        scheduledLookupComplete: true,
        scheduled: [] as object[],
        recentPublished: [live, { ...live, id: '906', text: 'Unrelated' }],
      },
    };
    // Reads only. Any send or delete reaches an undefined method on this Proxy
    // target, is recorded and fails.
    const reads = {
      getScheduledHistory: jest.fn(async () => telegram.queue),
      getManagedPostMessages: jest.fn(async () => telegram.history),
      getPublishedIdentity: jest.fn(async () => telegram.live),
      downloadChannelMessagesMedia: jest.fn(async () => telegram.photos),
    };
    const otherCalls: string[] = [];
    const mtproto = new Proxy(reads, {
      get(target, key) {
        if (key in target) return target[key as keyof typeof target];
        return () => {
          otherCalls.push(String(key));
          throw new Error(`Unexpected Telegram call: ${String(key)}`);
        };
      },
    });
    const approvals = new Set<string>();
    const access = {
      connectedAccount: async () => ({ telegramUserId: '41' }),
      mtprotoChannelReference: () => ({ telegramChatId: '512' }),
      accountCredentials: () => ({}),
    };
    const service = new TelegramMissingNativeDuplicateService(
      db as never,
      { requireWorkspaceRole: async () => ({ workspaceId }) } as never,
      access as never,
      mtproto as never,
      new TelegramManagedPostPresentationService(
        new TelegramManagedPostIdentityService(db as never),
      ),
      approvals,
    );
    const preview = () =>
      service.preview(user.id, channel.id, stale.id, keeper.id);
    const approve = async () => {
      const reviewed = await preview();
      approvals.add(reviewed.approvalDigest);
      return {
        publishedPostId: keeper.id,
        expectedRevision: reviewed.expectedRevision,
        approvedFingerprint: reviewed.approvedFingerprint,
      };
    };
    const retire = (input: Awaited<ReturnType<typeof approve>>) =>
      service.retire(user.id, channel.id, stale.id, input);
    const row = (id: string) =>
      db.telegramManagedPost.findUniqueOrThrow({ where: { id } });
    const journal = () =>
      db.telegramManagedPostLegacyWithdrawal.findUnique({
        where: { postId: stale.id },
      });
    const importQueue = async (
      queue: object[],
      downloadChannelMessagesMedia = async (): Promise<object[]> => [],
    ) => {
      const group = await db.postGroup.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          title: 'Imported',
          createdByMemberId: member.id,
        },
      });
      return new TelegramRemoteScheduledPostImportService(
        db as never,
        {
          getScheduledHistory: async () => queue,
          downloadChannelMessagesMedia,
        } as never,
        { info: jest.fn() } as never,
        { ensurePostGroupSystemColumnsAvailable: jest.fn() } as never,
        access as never,
        { sameImageUrls: () => true } as never,
        {
          ensureTelegramImportedSystemGroup: async () => group,
          normalizePostGroupNumbering: jest.fn(),
        } as never,
        { persistImmutableImages: async () => ({ urls: [] }) } as never,
      ).syncRemoteScheduledManagedPosts({
        workspaceId,
        channelId: channel.id,
        channel: { telegramChatId: '512', username: null },
        assignedMemberId: member.id,
        account: { id: 'alternate', telegramUserId: '42' } as never,
      });
    };
    const untouched = async () => {
      expect(await row(keeper.id)).toEqual(keeper);
      expect(await row(unrelated.id)).toEqual(unrelated);
      expect(otherCalls).toEqual([]);
    };
    return {
      user,
      member,
      workspaceId,
      channel,
      stale,
      keeper,
      common,
      target,
      neighbour,
      occurrences,
      telegram,
      reads,
      preview,
      approve,
      retire,
      row,
      journal,
      importQueue,
      untouched,
    };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;

  const state = async (test: Fixture, scheduledAt: string) =>
    (await test.occurrences()).find((slot) => slot.scheduledAt === scheduledAt)
      ?.state;

  const staleSnapshot = (test: Fixture) => ({
    id: '101',
    date: test.target.scheduledAt,
    text: 'Fixture caption',
    html: 'Fixture caption',
    hasMedia: true,
    mediaKind: 'MessageMediaPhoto',
    groupedId: null,
  });

  async function expectUnchanged(test: Fixture) {
    expect(await test.row(test.stale.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: test.stale.scheduledAt,
      publicationSlotId: test.stale.publicationSlotId,
      telegramScheduledMessageIds: test.stale.telegramScheduledMessageIds,
    });
    expect(await test.journal()).toBeNull();
    expect(await state(test, test.target.scheduledAt)).toBe('OCCUPIED');
  }

  it('releases only the exact slot, preserves the published copy, and survives replay and sync', async () => {
    const test = await fixture();
    expect(await state(test, test.target.scheduledAt)).toBe('OCCUPIED');
    const input = await test.approve();

    // Two concurrent requests settle the row once.
    const raced = await Promise.allSettled([
      test.retire(input),
      test.retire(input),
    ]);
    expect(raced.some(({ status }) => status === 'fulfilled')).toBe(true);
    expect(await state(test, test.target.scheduledAt)).toBe('AVAILABLE');
    expect(await state(test, test.neighbour.scheduledAt)).toBe('OCCUPIED');
    const retired = await test.row(test.stale.id);
    expect(retired).toMatchObject({
      status: 'FAILED',
      scheduledAt: null,
      publicationSlotId: null,
      telegramScheduledMessageIds: [],
      deliveryClaimOwner: null,
    });
    const proof = await test.journal();
    expect(proof?.evidence).toMatchObject({
      operation: 'missing-native-duplicate',
      outcome: 'FINALIZED',
      published: { postId: test.keeper.id, messageId: '907' },
      retired: {
        scheduledAt: test.target.scheduledAt,
        publicationSlotId: test.stale.publicationSlotId,
        scheduledMessageIds: ['101'],
      },
    });
    await test.untouched();

    const readsBeforeReplay = test.reads.getScheduledHistory.mock.calls.length;
    await expect(test.retire(input)).resolves.toMatchObject({
      status: 'retired',
    });
    expect(test.reads.getScheduledHistory).toHaveBeenCalledTimes(
      readsBeforeReplay,
    );
    expect(await test.row(test.stale.id)).toEqual(retired);
    expect(await test.journal()).toEqual(proof);

    // A stale queue snapshot seen through another account must not revive it.
    await expect(
      test.importQueue([staleSnapshot(test)]),
    ).resolves.toMatchObject({ importedScheduled: 0, revivedScheduled: 0 });
    expect(await state(test, test.target.scheduledAt)).toBe('AVAILABLE');
    await test.untouched();
  });

  it('rejects an unapproved request before reading Telegram', async () => {
    const test = await fixture();
    await expect(
      test.retire({
        publishedPostId: test.keeper.id,
        expectedRevision: test.stale.updatedAt.toISOString(),
        approvedFingerprint: 'a'.repeat(64),
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(test.reads.getScheduledHistory).not.toHaveBeenCalled();
    await expectUnchanged(test);
  });

  it.each<[string, (test: Fixture) => unknown]>([
    [
      'queue read fails',
      (t) =>
        t.reads.getScheduledHistory.mockRejectedValue(new Error('TIMEOUT')),
    ],
    [
      'published read fails',
      (t) => t.reads.getPublishedIdentity.mockRejectedValue(new Error('GONE')),
    ],
    [
      'history is partial',
      (t) => (t.telegram.history.recentPublishedComplete = false),
    ],
    [
      'exact ID lookup is partial',
      (t) => (t.telegram.history.scheduledLookupComplete = false),
    ],
    [
      'exact ID still exists',
      (t) => t.telegram.history.scheduled.push({ id: '101' }),
    ],
    [
      'queue still lists the ID',
      (t) => t.telegram.queue.push({ id: '101', text: '' }),
    ],
    [
      'queue lists matching content',
      (t) => t.telegram.queue.push({ id: '150', text: 'Fixture caption' }),
    ],
    [
      'history shows a second copy',
      (t) =>
        t.telegram.history.recentPublished.push({
          ...t.telegram.live,
          id: '950',
        }),
    ],
    [
      'history lacks the copy',
      (t) => t.telegram.history.recentPublished.shift(),
    ],
    ['live text differs', (t) => (t.telegram.live.text = 'Edited')],
    ['live media differs', (t) => (t.telegram.live.hasMedia = false)],
    ['live copy has buttons', (t) => (t.telegram.live.hasReplyMarkup = true)],
    [
      'live identity changed',
      (t) => (t.telegram.live.cancellationIdentity = 'edited'),
    ],
    [
      'the live link opens another address',
      (t) =>
        (t.telegram.live.captionIdentity = caption('https://example.test/x')),
    ],
    [
      'the live link is gone',
      (t) =>
        (t.telegram.live.captionIdentity = telegramCaptionIdentity(
          'Fixture caption',
          [new Api.MessageEntityBold({ offset: 0, length: 7 })],
        )),
    ],
    [
      'a live entity cannot be interpreted',
      (t) =>
        (t.telegram.live.captionIdentity = caption(
          'https://example.test/offer',
          new Api.MessageEntityUnknown({ offset: 0, length: 1 }),
        )),
    ],
    [
      'the live photo is another picture',
      async (t) =>
        (t.telegram.photos[0].buffer = await postcard({ background: '#fff' })),
    ],
    [
      'the live photo was edited',
      async (t) =>
        (t.telegram.photos[0].buffer = await postcard({ badge: true })),
    ],
    [
      'the live photo is unreadable',
      (t) => (t.telegram.photos[0].buffer = Buffer.from('not an image')),
    ],
    ['the live photo is missing', (t) => t.telegram.photos.pop()],
    [
      'the live photo download fails',
      (t) =>
        t.reads.downloadChannelMessagesMedia.mockRejectedValue(
          new Error('TIMEOUT'),
        ),
    ],
    [
      'the stored photo cannot be read',
      () => storedPhoto.mockRejectedValue(new Error('GONE')),
    ],
  ])('refuses an approved request when %s', async (_name, change) => {
    const test = await fixture();
    const input = await test.approve();
    await change(test);
    await expect(test.retire(input)).rejects.toMatchObject({ status: 409 });
    await expectUnchanged(test);
    await test.untouched();
  });

  const edit =
    (
      which: 'stale' | 'keeper',
      data: Prisma.TelegramManagedPostUncheckedUpdateInput,
    ) =>
    (test: Fixture) =>
      db.telegramManagedPost.update({ where: { id: test[which].id }, data });

  it.each<[string, (test: Fixture) => Promise<unknown>]>([
    ['the duplicate was touched after review', edit('stale', { title: 'x' })],
    ['the duplicate is claimed', edit('stale', { deliveryClaimOwner: 'w' })],
    ['a delivery was attempted', edit('stale', { deliveryAttemptCount: 1 })],
    ['a move is pending', edit('stale', { scheduleTargetAt: new Date() })],
    [
      'a Bot API conversion is prepared',
      edit('stale', { botApiConversionIntent: {} }),
    ],
    ['the deadline passed', edit('stale', { scheduledAt: new Date(0) })],
    [
      'the schedule is no longer missing',
      edit('stale', { telegramRemoteStatus: 'SCHEDULED' }),
    ],
    [
      'the keeper is unverified',
      edit('keeper', { telegramIdVerificationStatus: 'MISSING' }),
    ],
    ['the keeper is claimed', edit('keeper', { deliveryClaimOwner: 'w' })],
    ['the keeper media differs', edit('keeper', { imageUrls: [] })],
    [
      'the keeper buttons differ',
      edit('keeper', {
        buttonRows: [[{ text: 'a', url: 'https://a.test', style: 'default' }]],
      }),
    ],
    [
      'another post shares the scheduled ID',
      (t) =>
        db.telegramManagedPost.create({
          data: {
            ...t.common,
            text: 'Other',
            telegramScheduledMessageIds: ['101'],
          },
        }),
    ],
    [
      'a second published row has the same content',
      (t) =>
        db.telegramManagedPost.create({
          data: { ...t.common, status: 'PUBLISHED', publishedAt: new Date() },
        }),
    ],
    [
      'an older managed copy predates both rows',
      (t) =>
        db.telegramManagedPost.create({
          data: {
            ...t.common,
            status: 'PUBLISHED',
            telegramMessageIds: ['400'],
            createdAt: new Date(Date.now() - 90 * day),
            publishedAt: new Date(Date.now() - 80 * day),
          },
        }),
    ],
    [
      'an older channel message has the same caption',
      (t) =>
        db.telegramPost.create({
          data: {
            workspaceId: t.workspaceId,
            telegramChannelId: t.channel.id,
            telegramMessageId: '401',
            text: 'Fixture  caption',
            postDate: new Date(Date.now() - 80 * day),
          },
        }),
    ],
    [
      'a send outcome is uncertain',
      (t) =>
        db.telegramManagedPostSendOperation.create({
          data: {
            postId: t.stale.id,
            workspaceId: t.workspaceId,
            channelId: t.channel.id,
            sourceType: 'MTPROTO',
            sourceId: 'original',
            ordinal: 0,
            payloadHash: 'fixture',
            status: 'UNKNOWN',
          },
        }),
    ],
    [
      'a recovery exists',
      (t) =>
        db.telegramManagedPostNativeRecovery.create({
          data: {
            postId: t.stale.id,
            workspaceId: t.workspaceId,
            channelId: t.channel.id,
            sourceId: 'original',
            owner: 'w',
            scheduledAt: t.stale.scheduledAt!,
            oldMessageIds: ['101'],
          },
        }),
    ],
    [
      'the duplicate is an ad placement',
      async (t) => {
        const sale = await db.telegramAdSale.create({
          data: {
            workspaceId: t.workspaceId,
            advertiserName: 'Synthetic advertiser',
            settlementCurrency: 'UAH',
          },
        });
        await db.telegramAdSalePlacement.create({
          data: {
            workspaceId: t.workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: t.channel.id,
            managedPostId: t.stale.id,
            scheduledAt: t.stale.scheduledAt!,
            timezone: 'Europe/Kyiv',
            pricingMode: 'MANUAL',
            expectedViews: 1,
            recommendedPrice: 1,
            minimumPrice: 0,
            agreedPrice: 1,
            currency: 'UAH',
          },
        });
      },
    ],
    [
      'the duplicate is a mutual promotion delivery',
      async (t) => {
        const scope = { workspaceId: t.workspaceId };
        const at = t.stale.scheduledAt!;
        const folder = await db.mutualPromotionFolder.create({
          data: {
            ...scope,
            title: 'VP',
            startsAt: at,
            endsAt: at,
            createdByUserId: t.user.id,
          },
        });
        const link = await db.telegramInviteLink.create({
          data: {
            ...scope,
            telegramChannelId: t.channel.id,
            name: 'VP',
            url: `https://t.me/+${randomUUID()}`,
          },
        });
        const participant = await db.mutualPromotionFolderParticipant.create({
          data: {
            ...scope,
            folderId: folder.id,
            telegramChannelId: t.channel.id,
            inviteLinkId: link.id,
            role: 'PUBLISHER',
            inviteLinkMode: 'REUSABLE',
          },
        });
        const folderPost = await db.mutualPromotionFolderPost.create({
          data: {
            ...scope,
            folderId: folder.id,
            title: 'VP',
            scheduledAt: at,
            position: 0,
          },
        });
        await db.mutualPromotionPostDelivery.create({
          data: {
            ...scope,
            folderPostId: folderPost.id,
            participantId: participant.id,
            telegramChannelId: t.channel.id,
            managedPostId: t.stale.id,
          },
        });
      },
    ],
  ])('refuses preview and apply when %s', async (_name, change) => {
    const test = await fixture();
    const input = await test.approve();
    await change(test);
    const before = await test.row(test.stale.id);
    await expect(test.retire(input)).rejects.toMatchObject({ status: 409 });
    expect(await test.row(test.stale.id)).toEqual(before);
    expect(await test.journal()).toBeNull();
    if (_name !== 'the duplicate was touched after review')
      await expect(test.preview()).rejects.toMatchObject({ status: 409 });
  });

  it.each(['stale', 'keeper'] as const)(
    'rolls back when the %s row changes after Telegram was read',
    async (which) => {
      const test = await fixture();
      const input = await test.approve();
      test.reads.getScheduledHistory.mockImplementation(async () => {
        await edit(which, { deliveryClaimOwner: 'publisher' })(test);
        return test.telegram.queue;
      });
      await expect(test.retire(input)).rejects.toMatchObject({ status: 409 });
      expect(await test.row(test[which].id)).toMatchObject({
        deliveryClaimOwner: 'publisher',
      });
      await expectUnchanged(test);
    },
  );

  it('does not recreate the slot when an import read the journal before retirement committed', async () => {
    const test = await fixture();
    const input = await test.approve();
    const stalled = deferred();
    const release = deferred();
    const importing = test.importQueue([staleSnapshot(test)], async () => {
      stalled.resolve();
      await release.promise;
      return [];
    });
    await stalled.promise;
    await test.retire(input);
    release.resolve();

    await expect(importing).resolves.toMatchObject({ importedScheduled: 0 });
    expect(await state(test, test.target.scheduledAt)).toBe('AVAILABLE');
    await test.untouched();
  });

  it('refuses retirement when the import committed first', async () => {
    const test = await fixture();
    const input = await test.approve();
    await expect(
      test.importQueue([staleSnapshot(test)]),
    ).resolves.toMatchObject({ importedScheduled: 1 });
    await expect(test.retire(input)).rejects.toMatchObject({ status: 409 });
    await expectUnchanged(test);
  });

  it.each(['retirement', 'import'] as const)(
    'makes the %s wait for the same scheduled message',
    async (operation) => {
      const test = await fixture();
      const input = await test.approve();
      let settled = false;
      const { run } = await db.$transaction(async (tx) => {
        await lockScheduledMessages(tx, test.channel.id, ['101']);
        const run = (
          operation === 'import'
            ? test.importQueue([staleSnapshot(test)])
            : test.retire(input)
        ).finally(() => (settled = true));
        run.catch(() => undefined);
        await waitForLockWaiter(tx);
        expect(settled).toBe(false);
        return { run };
      });
      await expect(run).resolves.toBeDefined();
    },
  );

  async function waitForLockWaiter(tx: Prisma.TransactionClient) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [{ waiting }] = await tx.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_locks waiter JOIN pg_locks holder
            USING (locktype, database, classid, objid, objsubid)
          WHERE holder.pid = pg_backend_pid() AND holder.granted
            AND waiter.locktype = 'advisory' AND NOT waiter.granted
        ) AS waiting`;
      if (waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Nothing waited for the scheduled message lock.');
  }
});
