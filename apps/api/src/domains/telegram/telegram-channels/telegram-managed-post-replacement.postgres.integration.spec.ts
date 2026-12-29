import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { DueTaskSchedule } from '../../operations/scheduled-tasks/due-task-schedule';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';

// Explicit opt-in only, localhost only. Telegram is the only stubbed boundary.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('A ready draft takes the time of a scheduled post', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let memberId: string;
  let channelId: string;
  const at = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 10, 9, 10));

  beforeAll(() => {
    const { hostname } = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname))
      throw new Error('Publication PostgreSQL tests require localhost');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
  });
  afterAll(async () => db?.$disconnect());

  beforeEach(async () => {
    const id = randomUUID();
    const user = await db.user.create({
      data: {
        email: `replace-${id}@example.invalid`,
        name: 'Replace fixture',
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({
      data: {
        name: `Replace ${id}`,
        timezone: 'UTC',
        members: { create: { userId, role: 'admin' } },
      },
      include: { members: true },
    });
    workspaceId = workspace.id;
    memberId = workspace.members[0].id;
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Isolated test channel',
        telegramChatId: '700000001',
        autoSyncEnabled: false,
        assignedMemberId: memberId,
      },
    });
    channelId = channel.id;
  });

  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });

  const create = (
    title: string,
    data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
  ) =>
    db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title,
        text: `Text of ${title}`,
        ...data,
      },
    });
  type Schedule = Partial<Prisma.TelegramManagedPostUncheckedCreateInput>;
  const local: Schedule = {
    status: 'SCHEDULED',
    scheduleMode: 'LOCAL',
    sourceType: 'BOT',
    sourceId: 'bot',
    scheduledAt: at,
  };
  const native: Schedule = {
    status: 'SCHEDULED',
    scheduleMode: 'TELEGRAM_NATIVE',
    telegramRemoteStatus: 'SCHEDULED',
    sourceType: 'MTPROTO',
    sourceId: 'account',
    telegramScheduledMessageIds: ['812'],
    scheduledAt: at,
  };
  const read = (id: string) =>
    db.telegramManagedPost.findUniqueOrThrow({ where: { id } });
  type Row = Awaited<ReturnType<typeof read>>;

  function replacing(remove: () => Promise<unknown> = () => Promise.resolve()) {
    const access = {
      mtprotoChannelReference: () => ({ telegramChatId: '700000001' }),
      isProductionDeliveryRuntime: () => true,
      isCapabilityStale: () => false,
      checkBotPublishingAccess: () => Promise.resolve(true),
      botChatId: () => '-100700000001',
      telegramMessageUrlsForPost: () => [],
      connectedAccount: () => Promise.resolve({}),
      accountCredentials: () => ({}),
      botTokenForSource: () => Promise.resolve('fixture'),
    } as never;
    const queue = [{ id: '812', date: at.toISOString(), text: 'Text of old' }];
    const history: Array<{ id: string; text: string; date: string }> = [];
    const mtproto = {
      getScheduledHistory: jest.fn(() => Promise.resolve([...queue])),
      getManagedPostMessages: () =>
        Promise.resolve({
          recentPublishedComplete: true,
          recentPublished: history,
        }),
      deleteScheduledPost: jest.fn(
        async ({ beforeDelete }: { beforeDelete: () => Promise<void> }) => {
          await beforeDelete();
          await remove();
        },
      ),
    };
    const groups = { normalizePostGroupNumbering: jest.fn() } as never;
    const revisions = new TelegramManagedPostRevisionStore(db as never);
    const stub = {} as never;
    const botApi = jest.fn().mockResolvedValue({ message_id: 1005 });
    const journal = new TelegramManagedPostSendJournalService(db as never);
    const publisher = new TelegramManagedPostPublisherService(
      db as never,
      journal,
      mtproto as never,
      {
        sourcesForChannel: () =>
          Promise.resolve([
            {
              sourceType: 'BOT',
              sourceId: 'bot',
              permissions: { canPostMessages: true },
            },
          ]),
      } as never,
      { call: botApi } as never,
      access,
      new TelegramManagedPostPresentationService(
        new TelegramManagedPostIdentityService(db as never),
      ),
      revisions,
      groups,
      {
        persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }),
      } as never,
      { restoreCustomEmojiAfterBotDelivery: jest.fn() } as never,
      new TelegramManagedPostNativeRecoveryStore(db as never),
    );
    const publication = new TelegramManagedPostPublicationService(
      db as never,
      mtproto as never,
      stub,
      stub,
      access,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      stub,
      revisions,
      groups,
      stub,
      publisher,
    );
    const worker = new TelegramManagedPostReconciliationService(
      db as never,
      mtproto as never,
      stub,
      stub,
      access,
      stub,
      stub,
      stub,
      stub,
      new TelegramManagedPostDeliveryDispatcherService(
        db as never,
        publisher as never,
        journal,
        stub,
      ),
    );
    return {
      queue,
      history,
      readQueue: mtproto.getScheduledHistory,
      botApi,
      /** The ordinary publication pass at this moment, until `done`. */
      pass: async (now: Date, done: () => Promise<boolean>) => {
        jest.useFakeTimers({
          now,
          doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
        });
        try {
          const result = await worker.publishDueLocallyScheduledManagedPosts();
          for (let i = 0; i < 100 && !(await done()); i++) await tick();
          return result;
        } finally {
          jest.useRealTimers();
        }
      },
      deleted: mtproto.deleteScheduledPost,
      replace: (old: Row, draft: Row, scheduledAt = at) =>
        publication.replaceScheduledPost(userId, channelId, old.id, {
          draftId: draft.id,
          draftUpdatedAt: draft.updatedAt.toISOString(),
          scheduledAt: scheduledAt.toISOString(),
        }),
    };
  }

  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
  const wakeAt = () =>
    new DueTaskSchedule(db as never).nextDueAt(
      'telegram.managed_posts.publish_due',
    );

  /** An imported channel message that a paid placement is linked to. */
  async function placementWithMessage(telegramMessageId: string) {
    const post = await db.telegramPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramMessageId,
        postDate: at,
      },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Fixture',
        settlementCurrency: 'USD',
      },
    });
    await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channelId,
        telegramPostId: post.id,
        scheduledAt: at,
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 1,
        recommendedPrice: 1,
        minimumPrice: 1,
        agreedPrice: 1,
        currency: 'USD',
      },
    });
  }

  /** The API process dies at Telegram's delete: nothing after it ever runs. */
  async function crashed(deletedInTelegram: boolean, when = at) {
    const old = await create('old', {
      ...native,
      scheduledAt: when,
    });
    const draft = await create('draft');
    let died = () => {};
    const death = new Promise<void>((resolve) => (died = resolve));
    const run = replacing(() => {
      if (deletedInTelegram) run.queue.length = 0;
      died();
      return new Promise(() => undefined);
    });
    run.queue[0].date = when.toISOString();
    void run.replace(old, draft, when);
    await death;
    const lease = (await read(old.id)).deliveryNextAttemptAt!;
    // The next process knows when to look, without a person.
    expect(await wakeAt()).toEqual(lease);
    return { ...run, old, draft, lease: new Date(+lease + 1) };
  }

  const expectSwapped = async (old: Row, draft: Row) => {
    expect(await read(old.id)).toMatchObject({
      status: 'DRAFT',
      scheduledAt: null,
      telegramScheduledMessageIds: [],
      deliveryClaimOwner: null,
      text: 'Text of old',
    });
    expect(await read(draft.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      sourceId: 'bot',
      scheduledAt: at,
    });
  };

  it.each([
    ['waiting for the bot', local, 0],
    ['in the Telegram queue', native, 1],
  ] as const)('swaps a post %s', async (_name, schedule, deletions) => {
    const old = await create('old', schedule);
    const draft = await create('draft');
    const { replace, deleted } = replacing(async () => {
      // Nothing of the draft exists before Telegram confirms the cancellation.
      expect((await read(draft.id)).status).toBe('DRAFT');
    });

    await replace(old, draft);

    expect(deleted).toHaveBeenCalledTimes(deletions);
    await expectSwapped(old, draft);
  });

  it('keeps the old post when the draft changed since it was shown', async () => {
    const old = await create('old', native);
    const draft = await create('draft');
    await db.telegramManagedPost.update({
      where: { id: draft.id },
      data: { text: 'Edited', updatedAt: new Date(+draft.updatedAt + 5) },
    });
    const { replace, deleted } = replacing();

    await expect(replace(old, draft)).rejects.toThrow('changed');
    expect(deleted).not.toHaveBeenCalled();
    expect(await read(old.id)).toEqual(old);
    expect((await read(draft.id)).status).toBe('DRAFT');
  });

  it('hands the old native post to the bot when the draft is refused after the cancellation', async () => {
    const old = await create('old', native);
    const draft = await create('draft');
    const { replace } = replacing(() =>
      db.telegramManagedPost.update({
        where: { id: draft.id },
        data: { text: 'Edited', updatedAt: new Date(+draft.updatedAt + 5) },
      }),
    );

    await expect(replace(old, draft)).rejects.toThrow();
    expect(await read(old.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      sourceType: 'BOT',
      sourceId: 'bot',
      scheduledAt: at,
      telegramScheduledMessageIds: [],
      deliveryClaimOwner: null,
    });
    expect((await read(draft.id)).status).toBe('DRAFT');
  });

  it('never schedules the draft while the cancellation is unconfirmed', async () => {
    const old = await create('old', native);
    const draft = await create('draft');
    const { replace } = replacing(() =>
      Promise.reject(new Error('Lost reply')),
    );

    await expect(replace(old, draft)).rejects.toThrow('Lost reply');
    expect(await read(old.id)).toMatchObject({
      status: 'SCHEDULED',
      telegramScheduledMessageIds: ['812'],
    });
    expect((await read(draft.id)).status).toBe('DRAFT');
  });

  it('finishes a replacement interrupted after the acknowledged cancellation', async () => {
    const old = await create('old', {
      ...native,
      deliveryClaimOwner: 'native-cancel-acked:fixture',
    });
    const draft = await create('draft');
    const { replace, deleted } = replacing();

    await replace(old, draft);

    expect(deleted).not.toHaveBeenCalled();
    await expectSwapped(old, draft);
  });

  it.each([
    ['before the acknowledgement was saved', false, 0],
    ['after the acknowledgement was saved', true, 0],
    ['and the API came back only after the time', true, 61_000],
  ] as const)(
    'sends the old post once through the bot after a crash %s',
    async (_name, acknowledged, lateMs) => {
      const { old, draft, lease, pass, botApi } = await crashed(true);
      if (acknowledged)
        await db.telegramManagedPost.update({
          where: { id: old.id },
          data: { deliveryClaimOwner: 'native-cancel-acked:fixture' },
        });
      const isLocal = async () => (await read(old.id)).scheduleMode === 'LOCAL';

      await pass(lateMs ? new Date(+at + lateMs) : lease, isLocal);
      expect(await read(old.id)).toMatchObject({
        status: 'SCHEDULED',
        scheduledAt: at,
        sourceId: 'bot',
        telegramScheduledMessageIds: [],
        deliveryClaimOwner: null,
        deliveryNextAttemptAt: null,
        botApiConversionIntent: null,
      });
      expect(botApi).not.toHaveBeenCalled();
      expect(await wakeAt()).toEqual(at);

      const due = new Date(+at + lateMs);
      const sent = async () => {
        const row = await read(old.id);
        return row.status === 'PUBLISHED' && !row.deliveryClaimOwner;
      };
      expect(await pass(due, sent)).toMatchObject({ published: 1 });
      expect(await pass(due, sent)).toMatchObject({ considered: 0 });
      expect(botApi).toHaveBeenCalledTimes(1);
      expect(botApi).toHaveBeenCalledWith(
        expect.any(String),
        'sendMessage',
        expect.objectContaining({ text: 'Text of old' }),
      );
      expect((await read(draft.id)).status).toBe('DRAFT');
    },
  );

  it('does not touch a replacement that is still running', async () => {
    const { old, pass, lease } = await crashed(true);
    const before = await read(old.id);
    await pass(new Date(+lease - 1_000), () => tick().then(() => false));
    expect(await read(old.id)).toEqual(before);
  });

  it('is found by the documented query before an API rollback', async () => {
    const { old } = await crashed(true);
    const doc = readFileSync(
      join(
        __dirname,
        '../../../../../../docs/telegram/PUBLICATION_RELIABILITY.md',
      ),
      'utf8',
    );
    const [, sql] = doc
      .split('## Rollback after an interrupted replacement')[1]
      .split(/```(?:sql)?/);
    const rows = await db.$queryRawUnsafe<Array<{ id: string }>>(sql);
    expect(rows).toMatchObject([{ id: old.id, cancelled: false }]);
  });

  it('leaves the post to Telegram when the crash came before the cancellation', async () => {
    const { old, pass, lease, botApi } = await crashed(false);
    await pass(lease, async () => !(await read(old.id)).deliveryClaimOwner);
    expect(await read(old.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'TELEGRAM_NATIVE',
      telegramScheduledMessageIds: ['812'],
      deliveryClaimOwner: null,
      deliveryNextAttemptAt: null,
      botApiConversionIntent: null,
    });
    await pass(new Date(+at + 1_000), () => Promise.resolve(true));
    expect(botApi).not.toHaveBeenCalled();
  });

  it('never repeats a post that Telegram already sent', async () => {
    const { old, pass, history, botApi } = await crashed(true);
    history.push({ id: '900', text: 'Text of old', date: at.toISOString() });
    const late = new Date(+at + 61_000);
    await pass(late, async () => !(await read(old.id)).deliveryClaimOwner);
    expect((await read(old.id)).scheduleMode).toBe('TELEGRAM_NATIVE');
    await pass(late, () => Promise.resolve(true));
    expect(botApi).not.toHaveBeenCalled();
  });

  it('recognises the same post at the same time under another ID', async () => {
    const { old, pass, lease, queue } = await crashed(true);
    queue.push({ id: '813', date: at.toISOString(), text: 'Text of old' });
    await pass(lease, async () => !(await read(old.id)).deliveryClaimOwner);
    expect((await read(old.id)).scheduleMode).toBe('TELEGRAM_NATIVE');
  });

  const other = new Date(+at + 3_600_000).toISOString();
  it.each([
    ['a longer one in the queue', 'queue', 'Text of old and more', other],
    [
      'the same one at another time in the queue',
      'queue',
      'Text of old',
      other,
    ],
    ['a shorter one in the channel', 'history', 'Text of', at.toISOString()],
  ] as const)(
    'neither releases nor sends the post over a similar message: %s',
    async (_name, place, text, date) => {
      const { old, draft, lease, pass, botApi, ...remote } =
        await crashed(true);
      const claim = (await read(old.id)).deliveryClaimOwner;
      const message = { id: '900', text, date };
      remote[place].push(message);
      const told = async () => Boolean((await read(old.id)).lastError);
      await pass(lease, told);
      const held = await read(old.id);
      expect(held).toMatchObject({
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        deliveryClaimOwner: claim,
        lastError: expect.stringContaining('REPLACEMENT_UNCONFIRMED') as string,
      });
      expect(+held.deliveryNextAttemptAt!).toBeGreaterThan(+lease);

      // Once the similar message is explained, the next look settles the post.
      remote[place].length = 0;
      await pass(
        new Date(+held.deliveryNextAttemptAt! + 1),
        async () => (await read(old.id)).scheduleMode === 'LOCAL',
      );
      expect(await read(old.id)).toMatchObject({
        scheduleMode: 'LOCAL',
        scheduledAt: at,
        lastError: null,
      });
      expect(botApi).not.toHaveBeenCalled();
      expect((await read(draft.id)).status).toBe('DRAFT');
    },
  );

  it('takes a part of an album for neither the post nor its absence', async () => {
    const { old, pass, lease, queue, botApi } = await crashed(true);
    await db.telegramManagedPost.update({
      where: { id: old.id },
      data: { telegramScheduledMessageIds: ['812', '813'] },
    });
    queue.push({ id: '813', date: at.toISOString(), text: '' });
    await pass(lease, async () => Boolean((await read(old.id)).lastError));
    expect(await read(old.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'TELEGRAM_NATIVE',
      deliveryClaimOwner: expect.stringContaining('native-cancel') as string,
      lastError: expect.stringContaining('REPLACEMENT_UNCONFIRMED') as string,
    });
    expect(botApi).not.toHaveBeenCalled();
  });

  it.each(['a paid placement', 'a send of another post'])(
    'does not take the same text of %s for this post',
    async (owner) => {
      const { old, pass, lease, history, botApi } = await crashed(true);
      history.push({ id: '900', text: 'Text of old', date: at.toISOString() });
      if (owner === 'a paid placement') await placementWithMessage('900');
      else {
        const another = await create('another');
        await db.telegramManagedPostSendOperation.create({
          data: {
            postId: another.id,
            workspaceId,
            channelId,
            sourceType: 'BOT',
            sourceId: 'bot',
            ordinal: 0,
            payloadHash: 'fixture',
            status: 'ACKED',
            messageIds: ['900'],
          },
        });
      }
      await pass(lease, async () => Boolean((await read(old.id)).lastError));
      expect(await read(old.id)).toMatchObject({
        status: 'SCHEDULED',
        deliveryClaimOwner: expect.stringContaining('native-cancel') as string,
        lastError: expect.stringContaining('REPLACEMENT_UNCONFIRMED') as string,
      });
      expect(botApi).not.toHaveBeenCalled();
    },
  );

  const day = () => new Date(Math.floor(Date.now() / 1000) * 1000 + 86_400_000);

  it('reads Telegram about a hundred times, not thousands, for a post a day ahead', async () => {
    const when = day();
    const { old, pass, queue, readQueue } = await crashed(true, when);
    queue.push({ id: '900', text: 'Text of old, longer', date: '' });
    readQueue.mockClear();
    let row = await read(old.id);
    const looks: number[] = [];
    while (row.status === 'SCHEDULED') {
      const next = row.deliveryNextAttemptAt!;
      looks.push(+next);
      // The attempt first takes its own lease, then saves the next look.
      await pass(next, async () => {
        // One read: two could see the lease from both sides and take it for the
        // next look, which counts a pass that never read Telegram.
        const { status, deliveryNextAttemptAt } = await read(old.id);
        return (
          status !== 'SCHEDULED' ||
          ![+next, +next + 90_000].includes(+deliveryNextAttemptAt!)
        );
      });
      row = await read(old.id);
      expect(looks.length).toBeLessThan(200);
    }
    expect(readQueue).toHaveBeenCalledTimes(looks.length);
    expect(looks.length).toBeGreaterThan(100);
    expect(looks.length).toBeLessThan(150);
    // Near its time the post is looked at often again.
    const near = looks.filter((look) => look >= +when - 10 * 60_000);
    expect(near[1] - near[0]).toBe(30_000);
    expect(looks.at(-1)).toBeGreaterThanOrEqual(+when + 10 * 60_000);
  }, 60_000);

  it('does not read with an account until its flood wait ends', async () => {
    const when = day();
    const { old, pass, lease, readQueue } = await crashed(true, when);
    const copy: Partial<Row> = await read(old.id);
    delete copy.id;
    delete copy.createdAt;
    delete copy.updatedAt;
    // Another interrupted post of the same account, due at the same look.
    const second = await create('second', {
      ...(copy as Schedule),
      title: 'second',
      telegramScheduledMessageIds: ['850'],
    });
    readQueue.mockClear();
    readQueue.mockRejectedValueOnce(
      Object.assign(new Error('FLOOD_WAIT_3600'), { seconds: 3600 }),
    );
    const settled = async () => {
      const rows = [await read(old.id), await read(second.id)];
      return rows.every(({ lastError }) => lastError);
    };
    await pass(lease, settled);
    expect(readQueue).toHaveBeenCalledTimes(1);
    const until = +lease + 3_600_000;
    for (const { id } of [old, second])
      expect(+(await read(id)).deliveryNextAttemptAt!).toBeGreaterThanOrEqual(
        until,
      );
    await pass(new Date(until - 1_000), () => tick().then(() => false));
    expect(readQueue).toHaveBeenCalledTimes(1);
    await pass(
      new Date(until + 5_000),
      async () => (await read(old.id)).scheduleMode === 'LOCAL',
    );
    expect((await read(old.id)).scheduleMode).toBe('LOCAL');
  });

  it.each([1_000, 61_000, 5 * 60_000])(
    'leaves an unconfirmed post to a person %i ms after its time',
    async (lateMs) => {
      const { old, pass, botApi } = await crashed(true);
      const told = async () => Boolean((await read(old.id)).lastError);
      await pass(new Date(+at + lateMs), told);
      expect(await read(old.id)).toMatchObject({
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        lastError: expect.stringContaining('REPLACEMENT_UNCONFIRMED') as string,
      });

      const given = async () => (await read(old.id)).status === 'FAILED';
      await pass(new Date(+at + 10 * 60_000), given);
      // The state the overdue report and the checked restore already know.
      expect(await read(old.id)).toMatchObject({
        status: 'FAILED',
        lastError: 'NATIVE_SCHEDULE_MISSING',
        telegramRemoteStatus: 'MISSING',
        deliveryClaimOwner: null,
        deliveryNextAttemptAt: null,
      });
      expect(await wakeAt()).toBeNull();
      expect(botApi).not.toHaveBeenCalled();
    },
  );

  it("recovers after Telegram's answer was lost in a live process", async () => {
    const old = await create('old', native);
    const draft = await create('draft');
    const run = replacing(() => {
      run.queue.length = 0;
      return Promise.reject(new Error('Lost reply'));
    });
    await expect(run.replace(old, draft)).rejects.toThrow('Lost reply');
    const lease = (await read(old.id)).deliveryNextAttemptAt!;
    await run.pass(
      new Date(+lease + 1),
      async () => (await read(old.id)).scheduleMode === 'LOCAL',
    );
    expect(await read(old.id)).toMatchObject({
      scheduleMode: 'LOCAL',
      sourceId: 'bot',
      scheduledAt: at,
    });
  });

  it('changes nothing when the bot already started sending the old post', async () => {
    const old = await create('old', local);
    const draft = await create('draft');
    const { replace } = replacing();
    // The dispatcher claims the post between the check and the transaction.
    const { publishManagedPost } =
      TelegramManagedPostPublisherService.prototype;
    const spy = jest
      .spyOn(
        TelegramManagedPostPublisherService.prototype,
        'publishManagedPost',
      )
      .mockImplementation(async function (
        this: TelegramManagedPostPublisherService,
        ...args
      ) {
        await db.telegramManagedPost.update({
          where: { id: old.id },
          data: { status: 'PUBLISHING', deliveryClaimOwner: 'dispatcher' },
        });
        return publishManagedPost.apply(this, args);
      });

    await expect(replace(old, draft)).rejects.toThrow('changed meanwhile');
    spy.mockRestore();
    expect((await read(old.id)).status).toBe('PUBLISHING');
    expect((await read(draft.id)).status).toBe('DRAFT');
  });

  it('lets only one of two drafts take the time', async () => {
    const old = await create('old', local);
    const drafts = [await create('first'), await create('second')];
    const { replace } = replacing();

    const results = await Promise.allSettled(
      drafts.map((draft) => replace(old, draft)),
    );

    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(
      await db.telegramManagedPost.count({
        where: { workspaceId, status: 'SCHEDULED', scheduledAt: at },
      }),
    ).toBe(1);
    expect((await read(old.id)).status).toBe('DRAFT');
  });

  it.each([
    ['published', { status: 'PUBLISHED', publishedAt: at }, at, 'Only a'],
    ['moved', {}, new Date(+at + 60_000), 'another time'],
    ['due', { scheduledAt: new Date(1000) }, new Date(1000), 'about to go'],
  ] as const)('refuses a %s post', async (_name, change, seen, reason) => {
    const old = await create('old', { ...local, ...change });
    const draft = await create('draft');

    await expect(replacing().replace(old, draft, seen)).rejects.toThrow(reason);
    expect(await read(old.id)).toEqual(old);
    expect((await read(draft.id)).status).toBe('DRAFT');
  });
});
