import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { AiPostingAutopilotNotificationsService } from '../../operations/notifications/ai-posting-autopilot-notifications.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { readAutopilotReportPostIds } from './telegram-ai-posting-autopilot-report-posts';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;
const DAYS = 23; // 8–30 January, both inclusive
const MINUTE = 60_000;

function connect() {
  const target = new URL(url!);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
  )
    throw new Error('A disposable localhost test database is required');
  return testPrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
}

(url ? describe : describe.skip)('shared autopilot batch in PostgreSQL', () => {
  const origin = process.env.FRONTEND_URL;
  afterEach(() => {
    jest.useRealTimers();
    if (origin === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = origin;
  });

  it('fills five channels to one date, reports once and repeats nothing', async () => {
    const db = connect();
    // Only the clock moves: 8 January, 07:00 in Kyiv.
    jest.useFakeTimers({
      now: new Date('2027-01-08T05:00:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate',
        'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime'],
    });
    process.env.FRONTEND_URL = 'https://nexeloq.example.test';
    const { id: workspaceId } = await db.workspace.create({
      data: {
        name: `shared-batch-${randomUUID()}`, timezone: 'Europe/Kyiv',
        autopilotNotificationDestination: 'TELEGRAM_GROUP',
        autopilotErrorNotificationDestination: 'TELEGRAM_GROUP',
      },
    });
    const user = await db.user.create({
      data: { email: `${randomUUID()}@example.test`, passwordHash: 'x', name: 'Owner' },
    });
    try {
      const { id: assignedMemberId } = await db.workspaceMember.create({ data: { workspaceId, userId: user.id, role: 'owner' } });
      const plan = await db.telegramPublicationSchedule.create({
        data: {
          workspaceId, name: 'Plan',
          slots: { create: ['10:00', '18:00'].map((time, position) => ({ title: time, kind: 'CONTENT' as const, time, position })) },
        },
        include: { slots: true },
      });
      const channel = async (title: string, drafts: number, configuration = {}) => {
        const { id } = await db.telegramChannel.create({ data: { workspaceId, title } });
        await db.telegramChannelPublicationScheduleAssignment.create({
          data: { workspaceId, channelId: id, scheduleId: plan.id },
        });
        await db.telegramAiPostingSettings.create({
          data: {
            workspaceId, telegramChannelId: id, autopilotEnabled: true, mode: 'AUTOPILOT',
            draftExpirationDays: 60, autopilotNextRunAt: new Date(),
            configuration: {
              autopilotScheduleViaBot: true,
              autopilotSharedBatch: { firstRunOn: '2027-01-08', firstThrough: '2027-01-30' },
              ...configuration,
            },
          },
        });
        await db.telegramManagedPost.createMany({
          data: Array.from({ length: drafts }, (_, index) => ({
            workspaceId, assignedMemberId, telegramChannelId: id, title: `Draft ${index}`, text: `Draft ${index}`,
            imageUrls: [`https://example.test/${index}.jpg`],
            createdAt: new Date(Date.now() - 86_400_000 + index),
          })),
        });
        return id;
      };
      const full = await channel('Full', 50);
      const native = await channel('Native', 50);
      const sold = await channel('Sold ad', 50);
      const scarce = await channel('Scarce', 3);
      const flaky = await channel('Flaky', 50);
      const ids = [full, native, sold, scarce, flaky];

      const nativeAt = new Date('2027-01-09T08:00:00Z');
      const reserved = await db.telegramManagedPost.create({
        data: {
          workspaceId, assignedMemberId, telegramChannelId: native, title: 'Native', text: 'Native', status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE', scheduledAt: nativeAt,
          publicationSlotId: plan.slots.find(({ time }) => time === '10:00')!.id,
        },
      });
      const incompatible = await db.telegramManagedPost.create({
        data: {
          workspaceId, assignedMemberId, telegramChannelId: scarce, title: 'Button', text: 'Button',
          imageUrls: ['https://example.test/button.jpg'], createdAt: new Date(Date.now() - 2 * 86_400_000),
          buttonRows: [[{ text: 'Open', url: 'https://example.test' }]],
        },
      });
      const sale = await db.telegramAdSale.create({
        data: { workspaceId, advertiserName: 'Synthetic', status: 'CONFIRMED', settlementCurrency: 'UAH' },
      });
      const placement = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId, telegramAdSaleId: sale.id, telegramChannelId: sold, status: 'RESERVED',
          scheduledAt: new Date('2027-01-09T07:50:00Z'), topDurationMinutesSnapshot: 60,
          timezone: 'Europe/Kyiv', pricingMode: 'FIXED', expectedViews: 1,
          recommendedPrice: 1, minimumPrice: 1, agreedPrice: 1, currency: 'UAH',
        },
      });

      const generate = jest.fn();
      const publisher = new TelegramManagedPostPublisherService(
        db as never,
        { forPost: jest.fn() } as never,
        {} as never,
        { sourcesForChannel: async () => [{
          sourceId: 'bot', sourceType: 'BOT', permissions: { canPostMessages: true, canDeleteMessages: true },
        }] } as never,
        {} as never,
        {
          isProductionDeliveryRuntime: () => true, botTokenForSource: async () => 'test-token',
          mtprotoChannelReference: () => ({ telegramChatId: '-100123' }), refreshSystemBotPublishingAccess: jest.fn(),
        } as never,
        new TelegramManagedPostPresentationService(new TelegramManagedPostIdentityService(db as never)),
        { createManagedPostRevision: jest.fn() } as never,
        {} as never,
        { prepareRichPhoto: jest.fn() } as never,
        {} as never,
        {} as never,
      );
      const empty = {} as never;
      const publication = new TelegramManagedPostPublicationService(
        db as never, empty, empty, empty, empty, { workspace: async () => workspaceId } as never,
        empty, empty, empty, empty, publisher,
      );
      const schedule = publication.scheduleManagedPostForUser.bind(publication);
      let failures = 1;
      jest.spyOn(publication, 'scheduleManagedPostForUser').mockImplementation((...args) =>
        args[1] === flaky && failures-- > 0
          ? Promise.reject(new Error('SLOT_CONFLICT'))
          : schedule(...args));
      const membership = { resolveWorkspaceIdForUser: async () => workspaceId } as never;
      const channelRuns = new TelegramAiPostingAutopilotChannelService(
        db as never, { generate } as never, empty,
        new TelegramPublicationSchedulesService(db as never, membership, empty),
        publication, { require: jest.fn() } as never,
      );
      const sent: string[] = [];
      const modules: { registerRequestByContextId: jest.Mock; resolve: (token: unknown) => Promise<unknown> } = {
        registerRequestByContextId: jest.fn(),
        resolve: async (token) =>
          token === TelegramAiPostingAutopilotChannelService ? channelRuns
          : token === AiPostingAutopilotNotificationsService ? group
          : { sendToWorkspace: async (_id: string, html: string) => { sent.push(html); return { status: 'SENT' }; } },
      };
      const group = new AiPostingAutopilotNotificationsService(
        db as never, empty, empty, { canReceive: () => true, has: () => true } as never, empty, modules as never,
      );
      // A new instance per call: nothing survives in memory between the runs.
      const tick = () => new TelegramAiPostingAutopilotService(
        db as never, modules as never, membership,
        new TelegramAiPostingAutopilotNotificationService(db as never, modules as never),
      ).processDueBatch();
      const scheduled = async (telegramChannelId: string) =>
        db.telegramManagedPost.findMany({
          where: { telegramChannelId, status: 'SCHEDULED' }, orderBy: { scheduledAt: 'asc' },
        });

      await tick();
      // Four channels are done; the fifth was refused once and holds the common report.
      expect(sent).toEqual([]);
      jest.setSystemTime(Date.now() + 16 * MINUTE);
      await tick();
      expect(sent).toHaveLength(1);

      const slots = DAYS * 2;
      expect(await scheduled(full)).toHaveLength(slots);
      expect(await scheduled(flaky)).toHaveLength(slots);
      expect(await scheduled(native)).toHaveLength(slots);
      await expect(db.telegramManagedPost.findUnique({ where: { id: reserved.id } })).resolves.toEqual(reserved);
      const besideAd = await scheduled(sold);
      expect(besideAd).toHaveLength(slots - 1);
      expect(besideAd.map(({ scheduledAt }) => +scheduledAt!)).not.toContain(+nativeAt);
      await expect(db.telegramAdSalePlacement.findUnique({ where: { id: placement.id } })).resolves.toEqual(placement);
      expect(await scheduled(scarce)).toHaveLength(3);
      await expect(db.telegramManagedPost.findUnique({ where: { id: incompatible.id } }))
        .resolves.toMatchObject({ status: 'DRAFT' });
      for (const id of ids) {
        const times = (await scheduled(id)).map(({ scheduledAt }) => +scheduledAt!);
        expect(new Set(times).size).toBe(times.length);
        expect(times.at(-1)).toBeLessThan(+new Date('2027-01-30T22:00:00Z'));
      }

      const [report] = sent;
      expect(report).toContain('Автопилот · 5 каналов');
      expect(report).toContain(`В расписании · +${slots * 2 + (slots - 1) * 2 + 3}`);
      expect(report).toContain('Сохранено черновиков · 0');
      expect(report).toContain('Расходы · $0.00');
      expect(report.match(/по 30\.01 включительно · открытых слотов · 0/g)).toHaveLength(4);
      expect(report).toContain(`по 08.01 включительно · открытых слотов · ${slots - 3}`);
      expect(report).not.toContain('Ошибок');
      const link = new RegExp(`${flaky}/ai-posting\\?autopilotRunId=([^"&]+)`).exec(report)![1];
      expect(await readAutopilotReportPostIds(db as never, { workspaceId, telegramChannelId: flaky }, link))
        .toHaveLength(slots);

      // The same horizon again, after new drafts arrived: planned once, reported once.
      const before = await db.telegramManagedPost.count({ where: { workspaceId, status: 'SCHEDULED' } });
      await db.telegramManagedPost.create({
        data: { workspaceId, assignedMemberId, telegramChannelId: scarce, title: 'Late', text: 'Late', imageUrls: ['https://example.test/late.jpg'] },
      });
      await db.telegramAiPostingSettings.updateMany({ where: { workspaceId }, data: { autopilotNextRunAt: new Date() } });
      await tick();
      jest.setSystemTime(Date.now() + 60 * MINUTE);
      await tick();
      expect(sent).toHaveLength(1);
      expect(await db.telegramManagedPost.count({ where: { workspaceId, status: 'SCHEDULED' } })).toBe(before);
      const next = await db.telegramAiPostingSettings.findMany({
        where: { workspaceId }, select: { autopilotNextRunAt: true, autopilotLeaseOwner: true },
      });
      expect(new Set(next.map(({ autopilotNextRunAt }) => autopilotNextRunAt!.toISOString())))
        .toEqual(new Set(['2027-01-27T22:00:00.000Z']));
      expect(next.every(({ autopilotLeaseOwner }) => autopilotLeaseOwner === null)).toBe(true);
      expect(generate).not.toHaveBeenCalled();
      expect(await db.aiOperation.count({ where: { workspaceId } })).toBe(0);
    } finally {
      await db.telegramAdSale.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  }, 60_000);

  it('stops retrying a broken channel and names it in the one report', async () => {
    const db = connect();
    const { id: workspaceId } = await db.workspace.create({ data: { name: `shared-batch-${randomUUID()}` } });
    try {
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format();
      const [healthy, broken] = await Promise.all(['Healthy', 'Broken'].map(async (title) => {
        const { id } = await db.telegramChannel.create({ data: { workspaceId, title } });
        await db.telegramAiPostingSettings.create({
          data: {
            workspaceId, telegramChannelId: id, autopilotEnabled: true, mode: 'AUTOPILOT',
            autopilotNextRunAt: new Date(),
            configuration: { autopilotSharedBatch: { firstRunOn: today, firstThrough: today } },
          },
        });
        return id;
      }));
      const run = jest.fn(async (_workspaceId: string, channelId: string) => {
        if (channelId === broken) throw new Error('boom');
        return {
          status: 'COMPLETED', generated: 0, scheduled: 2, readyDrafts: 1, coverageDays: 1, errors: [],
          coveredThrough: today, openSlots: 0, scheduleMode: 'LOCAL', nextCheckHours: 24, costs: {},
        };
      });
      const notify = jest.fn();
      const modules = {
        registerRequestByContextId: jest.fn(),
        resolve: async (token: unknown) => token === TelegramAiPostingAutopilotChannelService
          ? { run }
          : { notify, retryDueDeliveries: async () => ({ delivered: 0, failed: 0 }) },
      };
      for (let attempt = 0; attempt < 7; attempt++) {
        await db.telegramAiPostingSettings.updateMany({ where: { workspaceId }, data: { autopilotNextRunAt: new Date(0) } });
        await new TelegramAiPostingAutopilotService(
          db as never, modules as never, {} as never,
          new TelegramAiPostingAutopilotNotificationService(db as never, modules as never),
        ).processDueBatch();
        // The healthy channel's parked report becomes due again.
        await db.telegramAiPostingAutopilotStage.updateMany({
          where: { status: 'PENDING', run: { workspaceId } }, data: { startedAt: new Date(0) },
        });
      }
      const runsOf = (id: string) => run.mock.calls.filter(([, channelId]) => channelId === id).length;
      expect([runsOf(healthy), runsOf(broken)]).toEqual([1, 5]);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0][0].body).toContain('Broken');
      expect(notify.mock.calls[0][0].body).toContain('Ошибок · 1');
      expect(notify.mock.calls[0][0].body).toContain('+2');
    } finally {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.$disconnect();
    }
  });

  /** One workspace whose channel runs are stubbed; `tick` starts a new service each time. */
  async function stubbed(titles: string[], run: (channelId: string) => Promise<unknown>) {
    const db = connect();
    jest.useFakeTimers({
      now: new Date('2027-01-08T05:00:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate',
        'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime'],
    });
    const { id: workspaceId } = await db.workspace.create({ data: { name: `shared-batch-${randomUUID()}` } });
    const ids: string[] = [];
    for (const title of titles) {
      const { id } = await db.telegramChannel.create({ data: { workspaceId, title } });
      await db.telegramAiPostingSettings.create({
        data: {
          workspaceId, telegramChannelId: id, autopilotEnabled: true, mode: 'AUTOPILOT', autopilotNextRunAt: new Date(),
          configuration: { autopilotSharedBatch: { firstRunOn: '2027-01-08', firstThrough: '2027-01-30' } },
        },
      });
      ids.push(id);
    }
    const notify = jest.fn();
    const modules = {
      registerRequestByContextId: jest.fn(),
      resolve: async (token: unknown) => token === TelegramAiPostingAutopilotChannelService
        ? { run: (_workspaceId: string, channelId: string) => run(channelId) }
        : { notify, retryDueDeliveries: async () => ({ delivered: 0, failed: 0 }) },
    };
    const tick = (prisma: unknown = db) => new TelegramAiPostingAutopilotService(
      prisma as never, modules as never, {} as never,
      new TelegramAiPostingAutopilotNotificationService(db as never, modules as never),
    ).processDueBatch();
    const close = async () => {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.$disconnect();
    };
    return { db, workspaceId, ids, notify, tick, close };
  }
  const done = {
    status: 'COMPLETED', generated: 0, scheduled: 2, readyDrafts: 1, coverageDays: 23, errors: [],
    coveredThrough: '2027-01-30', openSlots: 0, scheduleMode: 'LOCAL', nextCheckHours: 24, costs: {},
  };

  it('never puts a channel to sleep with an unfinished batch row when a write is lost', async () => {
    const box = await stubbed(['Healthy', 'Broken'], async (id) => {
      if (id === box.ids[1]) throw new Error('boom');
      return done;
    });
    try {
      // Every write that closes the batch row after a failed run is refused.
      const refuse = box.db.$extends({
        query: {
          telegramAiPostingAutopilotStage: {
            async updateMany({ args, query }) {
              const where = args.where as { stage?: unknown; runId?: unknown } | undefined;
              if (where?.runId && where.stage === 'SHARED_BATCH_REPORT' &&
                  (args.data as { status?: string }).status === 'PENDING' &&
                  await box.db.telegramAiPostingAutopilotRun.count({
                    where: { id: where.runId as string, telegramChannelId: box.ids[1] },
                  }))
                throw new Error('connection lost');
              return query(args);
            },
          },
        },
      });
      for (let attempt = 0; attempt < 5; attempt++) {
        await box.tick(refuse);
        jest.setSystemTime(Date.now() + 16 * MINUTE);
      }
      const broken = await box.db.telegramAiPostingSettings.findUniqueOrThrow({
        where: { telegramChannelId: box.ids[1] },
      });
      expect(+broken.autopilotNextRunAt!).toBeLessThan(Date.now());
      expect(box.notify).not.toHaveBeenCalled();
      // The lease of the lost run ends, the channel is closed and the report goes out.
      jest.setSystemTime(Date.now() + 61 * MINUTE);
      await box.tick();
      expect(box.notify).toHaveBeenCalledTimes(1);
      expect(box.notify.mock.calls[0][0].body).toContain('Broken');
    } finally {
      await box.close();
    }
  });

  it('stops waiting for a channel that never finished once the next batch starts', async () => {
    const box = await stubbed(['Healthy', 'Asleep'], async () => done);
    try {
      await box.db.telegramAiPostingSettings.update({
        where: { telegramChannelId: box.ids[1] }, data: { autopilotNextRunAt: new Date('2028-01-01T00:00:00Z') },
      });
      await box.tick();
      expect(box.notify).not.toHaveBeenCalled();
      await box.db.telegramAiPostingSettings.updateMany({
        where: { workspaceId: box.workspaceId }, data: { autopilotNextRunAt: new Date('2028-01-01T00:00:00Z') },
      });
      jest.setSystemTime(new Date('2027-01-27T22:00:00Z'));
      await box.tick();
      expect(box.notify).toHaveBeenCalledTimes(1);
    } finally {
      await box.close();
    }
  });

  it('reports a batch whose horizon ended before any channel finished', async () => {
    const box = await stubbed(['One', 'Two'], async () => { throw new Error('boom'); });
    try {
      await box.db.telegramAiPostingSettings.updateMany({
        where: { workspaceId: box.workspaceId },
        data: { configuration: { autopilotSharedBatch: { firstRunOn: '2027-01-08', firstThrough: '2027-01-08' } } },
      });
      await box.tick();
      jest.setSystemTime(new Date('2027-01-08T22:00:00Z'));
      await box.tick();
      await box.tick();
      expect(box.notify).toHaveBeenCalledTimes(1);
      expect(box.notify.mock.calls[0][0].body).toMatch(/One[^]*Two|Two[^]*One/);
    } finally {
      await box.close();
    }
  });

  /** Both channels failed once and the horizon ended; `Two` is not due until the test says so. */
  async function endedHorizon() {
    const box = await stubbed(['One', 'Two'], async () => { throw new Error('boom'); });
    await box.db.telegramAiPostingSettings.updateMany({
      where: { workspaceId: box.workspaceId },
      data: { configuration: { autopilotSharedBatch: { firstRunOn: '2027-01-08', firstThrough: '2027-01-08' } } },
    });
    await box.tick();
    jest.setSystemTime(new Date('2027-01-08T22:00:00Z'));
    const due = (at: Date) => box.db.telegramAiPostingSettings.update({
      where: { telegramChannelId: box.ids[1] }, data: { autopilotNextRunAt: at },
    });
    await due(new Date('2027-01-08T23:00:00Z'));
    return { ...box, makeTwoDue: () => due(new Date()) };
  }

  it('does not repeat the report for a channel that leaves the batch while it is being sent', async () => {
    const box = await endedHorizon();
    try {
      box.notify.mockImplementationOnce(async () => {
        await box.makeTwoDue();
        await box.tick();
      });
      await box.tick();
      jest.setSystemTime(Date.now() + 6 * MINUTE);
      await box.tick();
      expect(box.notify).toHaveBeenCalledTimes(1);
      expect(box.notify.mock.calls[0][0].body).toMatch(/One[^]*Two|Two[^]*One/);
    } finally {
      await box.close();
    }
  });

  it('leaves a row alone when another sender took the rest of the report first', async () => {
    const box = await endedHorizon();
    try {
      const rows = (status: string) => box.db.telegramAiPostingAutopilotStage.count({
        where: { stage: 'SHARED_BATCH_REPORT', status, run: { workspaceId: box.workspaceId } },
      });
      await box.db.telegramAiPostingAutopilotStage.updateMany({
        where: { stage: 'SHARED_BATCH_REPORT', run: { workspaceId: box.workspaceId } },
        data: { status: 'PENDING', startedAt: new Date() },
      });
      // The other sender wins between this sender's read and its claim.
      const late = box.db.$extends({
        query: {
          telegramAiPostingAutopilotStage: {
            async updateMany({ args, query }) {
              if ((args.data as { status?: string }).status === 'SENDING')
                await box.db.telegramAiPostingAutopilotStage.updateMany({
                  where: {
                    stage: 'SHARED_BATCH_REPORT',
                    run: { workspaceId: box.workspaceId, telegramChannelId: box.ids[0] },
                  },
                  data: { status: 'SENDING', startedAt: new Date(Date.now() + 5 * MINUTE) },
                });
              return query(args);
            },
          },
        },
      });
      await box.db.telegramAiPostingSettings.updateMany({
        where: { workspaceId: box.workspaceId }, data: { autopilotNextRunAt: new Date('2028-01-01T00:00:00Z') },
      });
      await box.tick(late);
      expect(box.notify).not.toHaveBeenCalled();
      expect([await rows('SENDING'), await rows('PENDING')]).toEqual([1, 1]);
    } finally {
      await box.close();
    }
  });

  it('sends the held ordinary report of a channel that enters a batch', async () => {
    const box = await stubbed(['Paid'], async () => done);
    try {
      await box.db.telegramAiPostingAutopilotRun.create({
        data: {
          workspaceId: box.workspaceId, telegramChannelId: box.ids[0], settingsVersion: 1, trigger: 'WEEKLY_DUE',
          status: 'STOPPED', summary: { ...done, generated: 7, topUpPending: true, costs: { text: '1.25' } },
          stages: { create: { stage: 'REPORT', status: 'DEFERRED', metadata: { batchId: 'old' } } },
        },
      });
      await box.tick();
      jest.setSystemTime(Date.now() + MINUTE);
      await box.tick();
      const bodies = box.notify.mock.calls.map(([{ body }]) => body as string);
      expect(bodies).toHaveLength(2);
      expect(bodies.filter((body) => body.includes('$1.25') && body.includes('· 7'))).toHaveLength(1);
    } finally {
      await box.close();
    }
  });

  it('lets a channel paused during the batch finish it after it is enabled again', async () => {
    let refused = true;
    const box = await stubbed(['Healthy', 'Paused'], async (id) =>
      id === box.ids[1] && refused ? { ...done, scheduled: 1, schedulingErrorCount: 1, errors: ['PLANNING_FAILED'] } : done);
    try {
      await box.tick();
      const paused = { where: { telegramChannelId: box.ids[1] } };
      await box.db.telegramAiPostingSettings.update({ ...paused, data: { autopilotEnabled: false } });
      jest.setSystemTime(Date.now() + 16 * MINUTE);
      await box.tick();
      expect(box.notify).toHaveBeenCalledTimes(1);
      refused = false;
      await box.db.telegramAiPostingSettings.update({ ...paused, data: { autopilotEnabled: true, autopilotNextRunAt: new Date() } });
      await box.tick();
      expect(box.notify).toHaveBeenCalledTimes(2);
      expect(box.notify.mock.calls[1][0].body).toContain('+2');
    } finally {
      await box.close();
    }
  });
});
