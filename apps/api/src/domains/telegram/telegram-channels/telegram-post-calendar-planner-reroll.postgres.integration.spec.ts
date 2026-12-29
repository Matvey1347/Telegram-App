import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const date = '2099-12-25';
const at = (time: string) => new Date(`${date}T${time}:00+02:00`);
const times = ['09:10', '12:10', '17:10', '20:10'];

integration('Reroll of a planned day in PostgreSQL', () => {
  let db: PrismaClient;
  let ids: { workspaceId: string; userId: string; channelId: string };
  let slots: Record<string, string>;
  let base: {
    workspaceId: string;
    telegramChannelId: string;
    assignedMemberId: string;
    text: string;
  };
  // Every change of a schedule in order, as Telegram would see it.
  let log: string[];
  let hooks: {
    schedule?: (id: string) => unknown;
    withdraw?: (id: string) => unknown;
  };

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local test database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

  beforeEach(async () => {
    log = [];
    hooks = {};
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Reroll test', timezone: 'Europe/Kyiv' },
    });
    const user = await db.user.create({
      data: {
        email: `reroll-${workspaceId}@example.test`,
        name: 'QA',
        passwordHash: '-',
      },
    });
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId: user.id },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Reroll QA' },
    });
    ids = { workspaceId, userId: user.id, channelId: channel.id };
    base = {
      workspaceId,
      telegramChannelId: channel.id,
      assignedMemberId: member.id,
      text: 'QA',
    };
    slots = {};
    for (const time of times)
      slots[time] = (
        await db.telegramPostPlannerSlot.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            time,
            timezone: 'Europe/Kyiv',
            weekday: new Date(date).getUTCDay(),
          },
        })
      ).id;
  });
  afterEach(async () => {
    const { workspaceId, userId } = ids;
    await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.delete({ where: { id: userId } });
  });

  const draft = (title: string) =>
    db.telegramManagedPost.create({
      data: { ...base, title, status: 'DRAFT' },
    });
  const planned = (time: string) =>
    db.telegramManagedPost.create({
      data: {
        ...base,
        title: `old ${time}`,
        status: 'SCHEDULED',
        scheduledAt: at(time),
        plannerRunId: 'before',
        plannerSlotId: slots[time],
        plannerPlannedAt: new Date(),
      },
    });
  const sellAd = async (time: string, minutes: number) => {
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId: ids.workspaceId,
        advertiserName: 'QA',
        settlementCurrency: 'UAH',
      },
    });
    await db.telegramAdSalePlacement.create({
      data: {
        workspaceId: ids.workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: ids.channelId,
        status: 'SCHEDULED',
        scheduledAt: at(time),
        topDurationMinutesSnapshot: minutes,
        timezone: 'Europe/Kyiv',
        pricingMode: 'FIXED',
        expectedViews: 0,
        recommendedPrice: 0,
        minimumPrice: 0,
        agreedPrice: 0,
        currency: 'UAH',
      },
    });
  };
  /** What stands on the day: "time title", in order. */
  const day = async () =>
    (
      await db.telegramManagedPost.findMany({
        where: { workspaceId: ids.workspaceId, status: 'SCHEDULED' },
        orderBy: [{ scheduledAt: 'asc' }, { title: 'asc' }],
      })
    ).map(
      (post) =>
        `${times.concat('13:10').find((time) => +at(time) === +post.scheduledAt!)} ${post.title}`,
    );

  const service = () => {
    const schedule = async (id: string, scheduledAt: Date) => {
      const { title } = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id },
      });
      try {
        await hooks.schedule?.(id);
      } catch (error) {
        // The real publisher keeps the refusal on the draft.
        await db.telegramManagedPost.update({
          where: { id },
          data: { status: 'FAILED', lastError: (error as Error).message },
        });
        throw error;
      }
      log.push(`+${title}`);
      return db.telegramManagedPost.update({
        where: { id },
        data: { status: 'SCHEDULED', scheduledAt },
      });
    };
    return new TelegramPostCalendarPlannerService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(ids.workspaceId),
      } as never,
      {
        scheduleManagedPostsBatch: async (
          _user: string,
          _channel: string,
          { items }: { items: { postId: string; scheduledAt: string }[] },
        ) => {
          for (const item of items)
            await schedule(item.postId, new Date(item.scheduledAt));
          return {
            action: 'SCHEDULE_BATCH',
            total: items.length,
            successCount: items.length,
            failedCount: 0,
            skippedCount: 0,
            results: items.map((item) => ({ ...item, success: true })),
          };
        },
      } as never,
      {
        publishManagedPost: (
          _workspace: string,
          _channel: string,
          id: string,
          scheduledAt: Date,
        ) => schedule(id, scheduledAt),
        returnManagedPostToDraft: async (
          _user: string,
          _channel: string,
          id: string,
          _onlyIfMissing?: boolean,
          expectedScheduledAt?: Date,
        ) => {
          const { title } = await db.telegramManagedPost.findUniqueOrThrow({
            where: { id },
          });
          await hooks.withdraw?.(id);
          const { scheduledAt } =
            await db.telegramManagedPost.findUniqueOrThrow({ where: { id } });
          if (expectedScheduledAt && +expectedScheduledAt !== +scheduledAt!)
            throw new Error('moved');
          log.push(`-${title}`);
          await db.telegramManagedPost.update({
            where: { id },
            data: { status: 'DRAFT', scheduledAt: null },
          });
        },
      } as never,
    );
  };
  const reroll = (dto: object = {}) =>
    service().rerollDay(ids.userId, ids.channelId, { date, ...dto });

  it('schedules the new post before the old one leaves, and leaves posts without a replacement', async () => {
    for (const time of times) await planned(time);
    await draft('new');
    const result = await reroll();
    expect(log).toEqual(['+new', '-old 09:10']);
    expect(await day()).toEqual([
      '09:10 new',
      '12:10 old 12:10',
      '17:10 old 17:10',
      '20:10 old 20:10',
    ]);
    expect(result.schedule).toMatchObject({ successCount: 1, failedCount: 0 });
    expect(
      await db.telegramManagedPost.findFirst({
        where: { title: 'new', workspaceId: ids.workspaceId },
      }),
    ).toMatchObject({
      plannerRunId: result.plannerRunId,
      plannerSlotId: slots['09:10'],
    });
  });

  it('never lets planned posts trade times when there is nothing to put instead', async () => {
    for (const time of times) await planned(time);
    await expect(reroll()).rejects.toThrow('Planner produced no assignments');
    expect(log).toEqual([]);
  });

  it('keeps the old post when the new one cannot be scheduled', async () => {
    for (const time of times) await planned(time);
    await draft('new');
    hooks.schedule = () => {
      throw new Error('refused');
    };
    const result = await reroll();
    expect(await day()).toEqual(times.map((time) => `${time} old ${time}`));
    expect(log).toEqual([]);
    expect(result.schedule).toMatchObject({ successCount: 0, failedCount: 1 });
    expect(result.schedule.results[0]).toMatchObject({ error: 'refused' });
  });

  it('takes the new post back when the old one cannot leave', async () => {
    const first = await planned('09:10');
    for (const time of times.slice(1)) await planned(time);
    await draft('new');
    hooks.withdraw = (id) => {
      if (id === first.id) throw new Error('Telegram refused');
    };
    const result = await reroll();
    expect(log).toEqual(['+new', '-new']);
    expect(await day()).toEqual(times.map((time) => `${time} old ${time}`));
    expect(result.schedule.results[0]).toMatchObject({
      success: false,
      error: 'Telegram refused',
    });
  });

  it('keeps the new post where a person put it when the old one cannot leave', async () => {
    const first = await planned('09:10');
    const replacement = await draft('new');
    hooks.withdraw = async (id) => {
      if (id !== first.id) return;
      await db.telegramManagedPost.update({
        where: { id: replacement.id },
        data: { scheduledAt: at('13:10') },
      });
      throw new Error('Telegram refused');
    };
    const result = await reroll({ limit: 1 });
    expect(await day()).toEqual(['09:10 old 09:10', '13:10 new']);
    expect(result.schedule.results[0]).toMatchObject({ success: false });
  });

  it('leaves a post alone that a person moved while the reroll was working', async () => {
    const first = await planned('09:10');
    for (const time of times.slice(1)) await planned(time);
    await draft('new');
    hooks.schedule = async () => {
      await db.telegramManagedPost.update({
        where: { id: first.id },
        data: { scheduledAt: at('13:10') },
      });
      await db.telegramManagedPostRevision.create({
        data: {
          ...base,
          title: 'old 09:10',
          telegramManagedPostId: first.id,
          actorMemberId: base.assignedMemberId,
          status: 'SCHEDULED',
          scheduledAt: at('09:10'),
          reason: 'before_schedule',
        },
      });
    };
    await reroll();
    expect(await day()).toEqual([
      '12:10 old 12:10',
      '13:10 old 09:10',
      '17:10 old 17:10',
      '20:10 old 20:10',
    ]);
  });

  it('leaves a post alone that a person moved in the last moment before it leaves', async () => {
    const first = await planned('09:10');
    await draft('new');
    hooks.withdraw = async (id) => {
      if (id === first.id)
        await db.telegramManagedPost.update({
          where: { id: first.id },
          data: { scheduledAt: at('13:10') },
        });
    };
    const result = await reroll({ limit: 1 });
    expect(log).toEqual(['+new', '-new']);
    expect(await day()).toEqual(['13:10 old 09:10']);
    expect(result.schedule.results[0]).toMatchObject({ error: 'moved' });
  });

  it('does not touch a post about to go out', async () => {
    for (const time of times) await planned(time);
    await draft('new');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(+at('09:05'));
    try {
      await reroll();
    } finally {
      clock.mockRestore();
    }
    expect(log).toEqual(['+new', '-old 12:10']);
  });

  it('gives no time under a sold ad to an ordinary post, neither by plan nor by reroll', async () => {
    for (const time of times.slice(0, 2)) await planned(time);
    await sellAd('12:00', 60);
    await sellAd('17:00', 60);
    for (const title of ['a', 'b', 'c', 'd']) await draft(title);
    const preview = await service().preview(ids.userId, ids.channelId, {
      from: date,
      to: date,
    });
    expect(preview.assignments.map((item) => item.scheduledAt)).toEqual([
      at('20:10').toISOString(),
    ]);
    await reroll();
    expect(
      (await day()).map((line) => line.replace(/ [abcd]$/, ' new')),
    ).toEqual(['09:10 new', '12:10 old 12:10', '20:10 new']);
  });
});
