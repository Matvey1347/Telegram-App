import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { type Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramScheduledMoveRefused } from '@api/telegram/shared/mtproto/telegram-mtproto-scheduled-move';
import { returnedToDraftData } from '../telegram-channels/telegram-managed-post-return-to-draft';
import { persistLocalManagedPostSchedule } from '../telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramManagedPostMoveRequestService } from '../telegram-channels/telegram-managed-post-move-request.service';
import { TelegramManagedPostScheduleIntentService } from '../telegram-channels/telegram-managed-post-schedule-intent.service';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';
import { updatePlacement } from './telegram-ad-sales-placement-editing';
import {
  assertPlacementTransition,
  schedulePlacement,
} from './telegram-ad-sales-publication-lifecycle';

/** Task 9711: an ad waiting in Telegram's own queue moves with its deal, and never goes out twice. */
const url = resolveAdSalesTestDatabaseUrl(process.env);
const run = url ? describe : describe.skip;
const hour = 3_600_000;

run('move of an ad scheduled in Telegram itself (real Postgres)', () => {
  let db: PrismaClient;
  let userId: string;
  let workspaceId: string;
  let telegramChannelId: string;
  let telegramAdSaleId: string;
  let assignedMemberId: string;
  let from: Date;
  let to: Date;
  /** Telegram's scheduled queue: message ID to its time. */
  let queue: Map<string, string>;
  const scheduleManagedPost = jest.fn();
  const mtproto = {
    getScheduledHistory: jest.fn(() =>
      Promise.resolve([...queue].map(([id, date]) => ({ id, date }))),
    ),
    getScheduledMessagesByIds: jest.fn(
      ({ messageIds }: { messageIds: string[] }) =>
        Promise.resolve(
          messageIds.flatMap((id) =>
            queue.has(id) ? [{ id, date: queue.get(id)! }] : [],
          ),
        ),
    ),
    editScheduledMessagesDate: jest.fn(),
  };
  const telegramMoves = (input: { messageIds: string[]; scheduleAt: Date }) => {
    input.messageIds.forEach((id) =>
      queue.set(id, input.scheduleAt.toISOString()),
    );
    return Promise.resolve();
  };
  const intents = () =>
    new TelegramManagedPostScheduleIntentService(
      db as never,
      {
        connectedAccount: () => Promise.resolve({ id: 'account' }),
        accountCredentials: () => ({ apiId: '1', apiHash: 'h', session: 's' }),
        mtprotoChannelReference: () => ({ username: 'test' }),
      } as never,
      mtproto as never,
    );

  beforeAll(async () => {
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    userId = (
      await db.user.create({
        data: {
          email: `zz-9711-${randomUUID()}@example.invalid`,
          name: 'ZZ',
          passwordHash: 'x',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: 'ZZ 9711' } })).id;
    assignedMemberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId, role: 'owner' },
      })
    ).id;
    telegramChannelId = (
      await db.telegramChannel.create({
        data: { workspaceId, title: 'native move' },
      })
    ).id;
    telegramAdSaleId = (
      await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'A',
          settlementCurrency: 'USD',
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mtproto.editScheduledMessagesDate.mockImplementation(telegramMoves);
    from = new Date(Math.floor(Date.now() / 1000) * 1000 + hour);
    to = new Date(+from + hour);
    queue = new Map([
      ['11', from.toISOString()],
      ['12', from.toISOString()],
    ]);
  });
  afterEach(async () => {
    await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
  });
  afterAll(async () => {
    await db?.workspace.deleteMany({ where: { id: workspaceId } });
    await db?.user.deleteMany({ where: { id: userId } });
    await db?.$disconnect();
  });

  async function ad(
    postData: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    sold: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateInput> = {},
  ) {
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId,
        assignedMemberId,
        title: 'Ad',
        text: 'Fixture',
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO',
        sourceId: 'account',
        telegramRemoteStatus: 'SCHEDULED',
        telegramScheduledMessageIds: ['11', '12'],
        scheduledAt: from,
        ...postData,
      },
    });
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId,
        telegramChannelId,
        managedPostId: post.id,
        status: 'SCHEDULED',
        scheduledAt: from,
        timezone: 'Europe/Kyiv',
        pricingMode: 'MANUAL',
        expectedViews: 0,
        recommendedPrice: 10,
        minimumPrice: 5,
        agreedPrice: 200,
        currency: 'USD',
        ...sold,
      },
    });
    const operations = {
      workspace: () => Promise.resolve(workspaceId),
      ensurePlacementBelongsToSale: () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
          include: { managedPost: true },
        }),
      getSaleDetails: () =>
        db.telegramAdSale.findUniqueOrThrow({
          where: { id: telegramAdSaleId },
          include: { placements: true },
        }),
      assertPlacementTransition: (...args: [never, never]) =>
        assertPlacementTransition(null, ...args),
      prisma: db,
      telegramManagedPostPublicationService: { scheduleManagedPost },
      telegramManagedPostMoveRequestService:
        new TelegramManagedPostMoveRequestService(db as never, intents()),
      botConfirmation: { sendScheduledOnce: () => Promise.resolve() },
      invalidateAvailabilityCache: () => undefined,
      appendPlacementFinancials: (row: object) => row,
      mapPlacement: (row: object) => row,
    } as never;
    return {
      edit: (dto: Parameters<typeof updatePlacement>[4]) =>
        updatePlacement(
          operations,
          userId,
          telegramAdSaleId,
          placement.id,
          dto,
        ),
      schedule: (at: Date) =>
        schedulePlacement(operations, userId, telegramAdSaleId, placement.id, {
          scheduledAt: at.toISOString(),
        }),
      converge: () => intents().converge(workspaceId, post.id),
      stored: () =>
        db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } }),
      sold: () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
    };
  }

  it('gives the same messages the new time and saves it in the deal', async () => {
    const { edit, stored, sold } = await ad();

    await edit({ scheduledAt: to.toISOString() });

    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);
    expect(scheduleManagedPost).not.toHaveBeenCalled();
    expect([...queue]).toEqual([
      ['11', to.toISOString()],
      ['12', to.toISOString()],
    ]);
    expect(await stored()).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: to,
      telegramScheduledMessageIds: ['11', '12'],
      deliveryClaimOwner: null,
    });
    expect(await sold()).toMatchObject({
      scheduledAt: to,
      scheduledManagedAt: to,
    });
  });

  it('keeps the old time everywhere when Telegram refuses', async () => {
    const { edit, stored, sold } = await ad();
    mtproto.editScheduledMessagesDate.mockRejectedValue(
      new TelegramScheduledMoveRefused('CHAT_ADMIN_REQUIRED'),
    );

    await expect(edit({ scheduledAt: to.toISOString() })).rejects.toThrow(
      'Telegram did not move the post',
    );

    expect(await stored()).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: null,
    });
    expect((await sold()).scheduledAt).toEqual(from);
  });

  it('finishes a move Telegram did not answer with the same messages', async () => {
    const { edit, converge, stored, sold } = await ad();
    mtproto.editScheduledMessagesDate.mockRejectedValueOnce(
      new Error('TIMEOUT'),
    );

    await edit({ scheduledAt: to.toISOString() });
    // The deal shows what was asked; the post still shows what Telegram holds.
    expect((await sold()).scheduledAt).toEqual(to);
    expect(await stored()).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: to,
    });
    // Another save of the deal meanwhile, money included, is no second move.
    await edit({ scheduledAt: to.toISOString(), agreedPrice: 250 });
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);

    await converge();
    expect(await stored()).toMatchObject({
      scheduledAt: to,
      telegramScheduledMessageIds: ['11', '12'],
    });
    expect(scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('touches nothing while another operation holds the post', async () => {
    const { edit, stored, sold } = await ad({
      deliveryClaimOwner: 'native-cancel:synthetic',
      deliveryClaimExpiresAt: new Date(Date.now() + hour),
    });

    await expect(edit({ scheduledAt: to.toISOString() })).rejects.toThrow(
      'nothing was moved',
    );

    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
    expect((await stored()).scheduledAt).toEqual(from);
    expect((await sold()).scheduledAt).toEqual(from);
  });

  it('refuses a time too close to move before anything is saved', async () => {
    const { edit, stored, sold } = await ad();
    const soon = new Date(Date.now() + 5 * 60_000);

    await expect(
      edit({
        scheduledAt: soon.toISOString(),
        isPermanent: true,
      }),
    ).rejects.toMatchObject({ response: { code: 'AD_POST_MOVE_TOO_CLOSE' } });

    expect(await stored()).toMatchObject({
      scheduledAt: from,
      scheduleTargetAt: null,
    });
    expect(await sold()).toMatchObject({
      scheduledAt: from,
      isPermanentSnapshot: false,
    });
  });

  it('moves the post of a placement that is only being scheduled now', async () => {
    const { schedule, stored, sold } = await ad({}, { status: 'RESERVED' });

    await schedule(to);

    expect(scheduleManagedPost).not.toHaveBeenCalled();
    expect((await stored()).scheduledAt).toEqual(to);
    expect(await sold()).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: to,
    });
    // The save stopped before the placement was marked: Telegram holds the time already.
    await db.telegramAdSalePlacement.updateMany({
      where: { workspaceId },
      data: { status: 'RESERVED' },
    });
    await schedule(to);
    expect((await sold()).status).toBe('SCHEDULED');
    expect(mtproto.editScheduledMessagesDate).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'returned to a draft',
      (id: string) =>
        db.telegramManagedPost.update({
          where: { id },
          data: returnedToDraftData(false),
        }),
    ],
    [
      'given to the bot',
      async (id: string) =>
        persistLocalManagedPostSchedule(
          db as never,
          await db.telegramManagedPost.findUniqueOrThrow({ where: { id } }),
          new Date(+to + hour),
          { sourceType: 'BOT', sourceId: 'bot' } as never,
        ),
    ],
  ])('forgets the asked time of a post %s', async (_name, leave) => {
    const { edit, converge, stored } = await ad();
    await edit({ scheduledAt: to.toISOString() });
    const { id, scheduleIntentRevision } = await stored();

    await leave(id);

    expect(await stored()).toMatchObject({
      scheduleTargetAt: null,
      scheduleCheckAt: null,
      scheduleIntentTimes: [],
      scheduleIntentRevision: scheduleIntentRevision + 1,
    });
    // Put into Telegram's queue anew for a third time: no pass brings it back.
    const third = new Date(+to + hour);
    queue = new Map([['21', third.toISOString()]]);
    await db.telegramManagedPost.update({
      where: { id },
      data: {
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO',
        sourceId: 'account',
        scheduledAt: third,
        telegramScheduledMessageIds: ['21'],
      },
    });
    mtproto.editScheduledMessagesDate.mockClear();
    expect(await converge()).toBeNull();
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
  });

  it('schedules a post the bot sends the usual way', async () => {
    const { edit } = await ad({
      scheduleMode: 'LOCAL',
      sourceType: 'BOT',
      telegramScheduledMessageIds: [],
    });

    await edit({ scheduledAt: to.toISOString() });

    expect(scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(mtproto.editScheduledMessagesDate).not.toHaveBeenCalled();
  });
});
