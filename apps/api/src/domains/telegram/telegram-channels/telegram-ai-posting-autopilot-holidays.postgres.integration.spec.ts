import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import type { TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;
const women = 'cmtzk1agp000k12rihbrl3d48';
const business = 'cmt0fz9g1a1780lnvi9uax4gu';
const empty = {} as never;

function connect() {
  const target = new URL(url!);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
  )
    throw new Error('A disposable localhost test database is required');
  return testPrismaClient({
    adapter: new PrismaPg({ connectionString: url! }),
  });
}

/** One workspace with a plan of two posts a day (10:00 and 18:00 Kyiv) and real scheduling through the bot. */
async function stand(
  db: ReturnType<typeof connect>,
  times = ['10:00', '18:00'],
) {
  const { id: workspaceId } = await db.workspace.create({
    data: { name: `holidays-${randomUUID()}`, timezone: 'Europe/Kyiv' },
  });
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      passwordHash: 'x',
      name: 'Owner',
    },
  });
  const { id: assignedMemberId } = await db.workspaceMember.create({
    data: { workspaceId, userId: user.id, role: 'owner' },
  });
  const plan = await db.telegramPublicationSchedule.create({
    data: {
      workspaceId,
      name: 'Plan',
      slots: {
        create: times.map((time, position) => ({
          title: time,
          kind: 'CONTENT' as const,
          time,
          position,
        })),
      },
    },
  });
  await db.aiWorkspaceConfig.create({
    data: {
      workspaceId,
      enabled: true,
      automaticEnabled: true,
      aiPostingUnlimited: true,
    },
  });
  await db.aiCategoryConfig.createMany({
    data: ['PLAN', 'TEXT', 'REVIEW', 'IMAGE'].map((stage) => ({
      workspaceId,
      category: `TELEGRAM_POSTING_${stage}`,
      modelId: 'test',
      enabled: true,
      automaticEnabled: true,
      maxInputTokens: 1,
      maxOutputTokens: 1,
      timeoutMs: 1,
      concurrencyLimit: 1,
    })),
  });
  const channel = async (id: string, configuration = {}, title = id) => {
    await db.telegramChannel.create({ data: { id, workspaceId, title } });
    await db.telegramChannelPublicationScheduleAssignment.create({
      data: { workspaceId, channelId: id, scheduleId: plan.id },
    });
    await db.telegramAiPostingSettings.create({
      data: {
        workspaceId,
        telegramChannelId: id,
        autopilotEnabled: true,
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        autopilotLeaseOwner: 'worker',
        autopilotLeaseExpiresAt: new Date(Date.now() + 3_600_000),
        configuration: {
          autopilotScheduleViaBot: true,
          autopilotStockTarget: 100,
          ...configuration,
        },
      },
    });
  };
  let order = 0;
  const post = async (
    telegramChannelId: string,
    title: string,
    options: {
      window?: TelegramAiPostingDateWindow;
      at?: string;
      manual?: boolean;
      returned?: boolean;
    } = {},
  ) => {
    const { id } = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        assignedMemberId,
        telegramChannelId,
        title,
        text: title,
        imageUrls: [`https://example.test/${order}.jpg`],
        createdAt: new Date(Date.now() - 86_400_000 + order++),
        ...(options.at
          ? {
              status: 'SCHEDULED',
              scheduleMode: 'LOCAL',
              scheduledAt: new Date(options.at),
            }
          : {}),
        ...(options.returned
          ? {
              revisions: {
                create: {
                  workspaceId,
                  telegramChannelId,
                  title,
                  status: 'SCHEDULED',
                  assignedMemberId,
                  reason: 'before_return_to_draft',
                },
              },
            }
          : {}),
        ...(options.manual
          ? {}
          : {
              aiPostingGeneration: {
                create: {
                  workspaceId,
                  telegramChannelId,
                  settingsVersion: 1,
                  attempts: 1,
                  ideaSources: [],
                  modelUsage: options.window
                    ? { dateWindow: options.window }
                    : {},
                },
              },
            }),
      },
    });
    return id;
  };
  const revisions = { createManagedPostRevision: jest.fn() } as never;
  const publisher = new TelegramManagedPostPublisherService(
    db as never,
    { forPost: jest.fn() } as never,
    empty,
    {
      sourcesForChannel: async () => [
        {
          sourceId: 'bot',
          sourceType: 'BOT',
          permissions: { canPostMessages: true, canDeleteMessages: true },
        },
      ],
    } as never,
    empty,
    {
      isProductionDeliveryRuntime: () => true,
      botTokenForSource: async () => 'test-token',
      mtprotoChannelReference: () => ({ telegramChatId: '-100123' }),
      refreshSystemBotPublishingAccess: jest.fn(),
    } as never,
    new TelegramManagedPostPresentationService(
      new TelegramManagedPostIdentityService(db as never),
    ),
    revisions,
    empty,
    { prepareRichPhoto: jest.fn() } as never,
    empty,
    empty,
  );
  const publication = new TelegramManagedPostPublicationService(
    db as never,
    empty,
    empty,
    empty,
    empty,
    { workspace: async () => workspaceId } as never,
    empty,
    revisions,
    { normalizePostGroupNumbering: jest.fn() } as never,
    empty,
    publisher,
  );
  const generate = jest.fn();
  const service = new TelegramAiPostingAutopilotChannelService(
    db as never,
    { generate } as never,
    empty,
    new TelegramPublicationSchedulesService(
      db as never,
      { resolveWorkspaceIdForUser: async () => workspaceId } as never,
      empty,
    ),
    publication,
    { require: jest.fn() } as never,
  );
  const run = async (channelId: string) => {
    const { id } = await db.telegramAiPostingAutopilotRun.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        settingsVersion: 1,
        trigger: 'SCHEDULED',
        status: 'RUNNING',
      },
    });
    return service.run(workspaceId, channelId, id, 'worker');
  };
  const scheduled = async (telegramChannelId: string) => {
    const days = new Map<string, string[]>();
    for (const item of await db.telegramManagedPost.findMany({
      where: { telegramChannelId, status: 'SCHEDULED' },
      orderBy: { scheduledAt: 'asc' },
    })) {
      const day = item.scheduledAt!.toLocaleDateString('sv-SE', {
        timeZone: 'Europe/Kyiv',
      });
      days.set(day, [...(days.get(day) ?? []), item.title]);
    }
    return days;
  };
  const clean = async () => {
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.delete({ where: { id: user.id } });
  };
  return { channel, post, run, scheduled, generate, clean };
}

// Real PostgreSQL setup per test: the 5 s default flakes on CI runners.
jest.setTimeout(30_000);

(url ? describe : describe.skip)(
  'autopilot drafts with a date window in PostgreSQL',
  () => {
    const at = (now: string) =>
      jest.useFakeTimers({
        now: new Date(now),
        doNotFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'setImmediate',
          'clearImmediate',
          'nextTick',
          'queueMicrotask',
          'performance',
          'hrtime',
        ],
      });
    // Hundreds of posts are created one by one: over 5 s on a slow CI runner.
    jest.setTimeout(30_000);
    afterEach(() => jest.useRealTimers());
    // Every post is written through the real scheduling, which takes CI 5 seconds and more per test.
    jest.setTimeout(30_000);

    it('keeps winter out of summer and gives a full holiday to its post within the daily plan', async () => {
      const db = connect();
      at('2027-08-10T04:00:00Z');
      const { channel, post, run, scheduled, clean } = await stand(db);
      try {
        await channel(business, { autopilotStockOnly: true });
        const winter = await post(business, 'winter', {
          window: { season: 'winter', month: 1 },
        });
        const christmas = await post(business, 'christmas', {
          window: { date: '2027-12-25', occasion: 'Різдво Христове' },
        });
        const declined = await post(business, 'declined', {
          window: { date: '2027-08-24', occasion: 'День Незалежності України' },
          returned: true,
        });
        await post(business, 'holiday', {
          window: { date: '2027-08-24', occasion: 'День Незалежності України' },
        });
        for (let index = 0; index < 50; index++)
          await post(business, `plain ${index}`);
        // The holiday is already full: a post a person wrote in the morning, an automatic one in the evening.
        await post(business, 'by hand', {
          at: '2027-08-24T07:00:00Z',
          manual: true,
        });
        await post(business, 'ordinary', { at: '2027-08-24T15:00:00Z' });

        expect(await run(business)).toMatchObject({
          errors: [],
          schedulingErrorCount: 0,
        });

        const days = await scheduled(business);
        expect(days.get('2027-08-24')).toEqual(['by hand', 'holiday']);
        expect([...days.values()].every((titles) => titles.length === 2)).toBe(
          true,
        );
        expect(days.size).toBe(20);
        const drafts = await db.telegramManagedPost.findMany({
          where: { id: { in: [winter, christmas, declined] } },
        });
        expect(drafts.map(({ status }) => status)).toEqual([
          'DRAFT',
          'DRAFT',
          'DRAFT',
        ]);
        const replaced = await db.telegramManagedPost.findFirstOrThrow({
          where: { telegramChannelId: business, title: 'ordinary' },
        });
        // Back among the drafts, it may already have another day.
        expect(replaced.scheduledAt?.toISOString().slice(0, 10)).not.toBe(
          '2027-08-24',
        );

        await run(business);
        expect(await scheduled(business)).toEqual(days);
      } finally {
        await clean();
        await db.$disconnect();
      }
    });

    it("writes the 8 March post for a women's channel only, once, and puts it on its day", async () => {
      const db = connect();
      at('2027-03-01T05:00:00Z');
      const { channel, post, run, scheduled, generate, clean } =
        await stand(db);
      try {
        for (const id of [women, business]) {
          await channel(id);
          for (let index = 0; index < 110; index++)
            await post(id, `plain ${index}`);
        }
        generate.mockImplementation(async (...args: unknown[]) => {
          const windows = args[11] as TelegramAiPostingDateWindow[];
          for (const window of windows)
            await post(args[1] as string, 'holiday', { window });
          return { generated: [], failures: [], runId: 'run', version: 1 };
        });

        await run(business);
        expect(generate).not.toHaveBeenCalled();
        await run(women);
        await run(women);
        expect(generate).toHaveBeenCalledTimes(1);
        expect(generate.mock.calls[0][11]).toEqual([
          { date: '2027-03-08', occasion: 'Міжнародний жіночий день' },
        ]);

        const days = await scheduled(women);
        expect(days.get('2027-03-08')?.[0]).toBe('holiday');
        expect(
          [...days]
            .filter(([, titles]) => titles.includes('holiday'))
            .map(([day]) => day),
        ).toEqual(['2027-03-08']);
        expect([...days.values()].every((titles) => titles.length <= 2)).toBe(
          true,
        );
        expect([...(await scheduled(business)).values()].flat()).not.toContain(
          'holiday',
        );
      } finally {
        await clean();
        await db.$disconnect();
      }
    });

    it('draws postcards for the first free months of a long horizon, not for the days after it', async () => {
      const db = connect();
      at('2027-02-10T04:00:00Z');
      const { channel, post, run, generate, clean } = await stand(db, [
        '09:10',
        '20:10',
      ]);
      try {
        const id = `cards-${randomUUID()}`;
        await channel(id, { autopilotCoverageDays: 180 }, 'Улюблені листівки');
        for (let index = 0; index < 30; index++) {
          await post(id, 'Доброго ранку!');
          await post(id, 'На добраніч!');
        }
        generate.mockResolvedValue({
          generated: [],
          failures: [],
          runId: 'run',
          version: 1,
        });

        // 40 slots are filled at once; the other 20 cards reach 11 March, far from the end in August.
        expect(await run(id)).toMatchObject({ scheduled: 40 });
        const windows = (generate.mock.calls as unknown[][]).flatMap(
          (args) => args[11] as TelegramAiPostingDateWindow[],
        );
        expect(windows[0]).toEqual({ season: 'spring', month: 3 });
        expect(
          windows.every(
            (window) => 'season' in window && window.season === 'spring',
          ),
        ).toBe(true);
      } finally {
        await clean();
        await db.$disconnect();
      }
    });
  },
);
