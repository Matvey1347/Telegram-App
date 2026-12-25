import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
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
    db = new PrismaClient({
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
      connectedAccount: () => Promise.resolve({}),
      accountCredentials: () => ({}),
      botTokenForSource: () => Promise.resolve('fixture'),
    } as never;
    const mtproto = {
      getScheduledHistory: () =>
        Promise.resolve([
          { id: '812', date: at.toISOString(), text: 'Text of old' },
        ]),
      deleteScheduledPost: jest.fn(remove),
    };
    const groups = { normalizePostGroupNumbering: jest.fn() } as never;
    const revisions = new TelegramManagedPostRevisionStore(db as never);
    const stub = {} as never;
    const publisher = new TelegramManagedPostPublisherService(
      db as never,
      new TelegramManagedPostSendJournalService(db as never),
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
      stub,
      access,
      new TelegramManagedPostPresentationService(
        new TelegramManagedPostIdentityService(db as never),
      ),
      revisions,
      groups,
      stub,
      stub,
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
    return {
      deleted: mtproto.deleteScheduledPost,
      replace: (old: Row, draft: Row, scheduledAt = at) =>
        publication.replaceScheduledPost(userId, channelId, old.id, {
          draftId: draft.id,
          draftUpdatedAt: draft.updatedAt.toISOString(),
          scheduledAt: scheduledAt.toISOString(),
        }),
    };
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
