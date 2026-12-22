import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { WorkspaceService } from '../../../common/workspace.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { hasUnsettledAutopilotCharge } from './telegram-ai-posting-autopilot-refill-day';
import { TelegramAiPostingContentModelService } from './telegram-ai-posting-content-model.service';
import { TelegramAiPostingService } from './telegram-ai-posting.service';

const connectionString = process.env.AI_POSTING_SETTINGS_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('AI Posting settings transactions in PostgreSQL', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ai_posting_settings_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error(
        'Settings integration requires a localhost ai_posting_settings_qa_* scratch database',
      );
    }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('persists a stock target of 100 and serves it after a reload', async () => {
    const workspace = await db.workspace.create({ data: { name: 'Synthetic stock target QA' } });
    try {
      const { id } = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Synthetic stock target QA' },
      });
      const service = () => new TelegramAiPostingService(
        db as unknown as PrismaService,
        { resolveWorkspaceIdForUser: () => Promise.resolve(workspace.id) } as unknown as WorkspaceService,
        new TelegramAiPostingContentModelService(),
      );
      const save = (autopilotStockTarget: number) => service().save('qa-user', id, {
        configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotStockTarget },
      });
      await save(100);
      await expect(save(99)).rejects.toThrow('AI_POSTING_AUTOPILOT_STOCK_TARGET_INVALID');
      const stored = await db.telegramAiPostingSettings.findFirstOrThrow({ where: { telegramChannelId: id } });
      expect(stored.configuration).toMatchObject({ autopilotStockTarget: 100 });
      expect((await service().get('qa-user', id)).configuration.autopilotStockTarget).toBe(100);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
    }
  });

  it('blocks a refill on every unresolved automatic charge of the channel, even without run history', async () => {
    const workspace = await db.workspace.create({ data: { name: 'Synthetic refill QA' } });
    const channel = 'refill-qa';
    const blocked = (telegramChannelId = channel) => hasUnsettledAutopilotCharge(
      db as unknown as PrismaService, { workspaceId: workspace.id, telegramChannelId },
    );
    const charge = (operationId: string, data: Partial<Prisma.AiOperationUncheckedCreateInput> = {}) =>
      db.aiOperation.create({
        data: {
          workspaceId: workspace.id, operationId, actorUserId: 'qa-user', category: 'TELEGRAM_POSTING_TEXT',
          provider: 'qa', model: 'qa', mode: 'AUTOMATIC', fingerprint: operationId, status: 'UNKNOWN',
          pricingStatus: 'UNKNOWN', reservedCost: 1, configurationSnapshot: {}, pricingSnapshot: {},
          // The run these charges point to was removed by retention.
          aiPostingChannelId: channel, aiPostingMode: 'AUTOMATIC', aiPostingAutopilotRunId: 'removed-run',
          deadlineAt: new Date(), expiresAt: new Date(), ...data,
        },
      });
    try {
      await charge('manual', { mode: 'MANUAL', aiPostingMode: 'TEST', aiPostingAutopilotRunId: null });
      await charge('reconciled', { status: 'RECONCILED', pricingStatus: 'MANUAL', actualCost: 0 });
      await charge('failed', { status: 'FAILED', pricingStatus: 'NOT_SENT' });
      await charge('never-sent', { pricingStatus: 'NOT_SENT' });
      await charge('priced', { pricingStatus: 'PRICED', actualCost: '0.01' });
      await charge('other-feature', { aiPostingChannelId: null, businessObjectId: channel, category: 'LEAD_ANALYSIS' });
      expect(await blocked()).toBe(false);

      for (const [name, data] of Object.entries({
        unknown: {},
        crashed: { status: 'RUNNING' },
        unpriced: { pricingStatus: 'UNPRICED' },
        'before channel columns': {
          aiPostingChannelId: null, aiPostingMode: null, aiPostingAutopilotRunId: null, businessObjectId: channel,
        },
      })) {
        const { id } = await charge(name, data);
        expect([name, await blocked(), await blocked('another-channel')]).toEqual([name, true, false]);
        await db.aiOperation.update({ where: { id }, data: { status: 'RECONCILED', pricingStatus: 'MANUAL' } });
        expect([name, await blocked()]).toEqual([name, false]);
      }
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
    }
  });

  it('rolls back a large replacement after writing its links and permits a retry', async () => {
    const QUERY_LATENCY_MS = 5;
    const sleep = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    let queries = 0;
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic settings QA' },
    });
    try {
      const { id: channelId } = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Synthetic settings QA' },
      });
      const membership = {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspace.id),
      } as unknown as WorkspaceService;
      const model = new TelegramAiPostingContentModelService();
      // Every query pays a fixed latency, so the save/get paths are measured against a remote-like database.
      const slowDb = db.$extends({
        query: {
          async $allOperations({ args, query }) {
            queries += 1;
            await sleep(QUERY_LATENCY_MS);
            return query(args) as Promise<unknown>;
          },
        },
      });
      const service = new TelegramAiPostingService(
        slowDb as unknown as PrismaService,
        membership,
        model,
      );
      const where = { workspaceId: workspace.id, telegramChannelId: channelId };
      const snapshot = () =>
        Promise.all([
          db.telegramAiPostingSettings.findFirstOrThrow({ where }),
          db.telegramAiPostingIdea.findFirstOrThrow({ where }),
          db.telegramAiPostingSphere.findMany({
            where,
            orderBy: { id: 'asc' },
          }),
          db.telegramAiPostingLength.findMany({
            where,
            orderBy: { id: 'asc' },
          }),
          db.telegramAiPostingRubric.findMany({
            where,
            include: { lengths: { orderBy: { lengthId: 'asc' } } },
            orderBy: { id: 'asc' },
          }),
        ]);

      const configuration = {
        historyMode: 'all',
        hashtags: 'disabled',
        imageMode: 'hybrid',
        topic: 'Synthetic editorial topic',
        mediaPreferences: Array.from({ length: 12 }, (_, i) => ({
          id: `media-${i}`,
          name: `Media ${i}`,
          description: '',
          emoji: '🎨',
          references: [],
        })),
        spheres: Array.from({ length: 44 }, (_, i) => ({
          id: `sphere-${i}`,
          name: `Sphere ${i}`,
          parentId: i < 10 ? null : `sphere-${i % 10}`,
          mediaPreferenceId: `media-${i % 12}`,
        })).reverse(),
        rubrics: Array.from({ length: 31 }, (_, i) => ({
          id: `rubric-${i}`,
          name: `Rubric ${i}`,
          sphereId: `sphere-${i + 10}`,
          emojiIconId: `icon-${i}`,
          lengthIds: ['short', 'long'],
        })),
      };
      queries = 0;
      const saved = await service.save('qa-user', channelId, { configuration });
      // Bulk writes keep the save at a fixed number of round trips (measured 13 for 31 rubrics and 62 links).
      expect(queries).toBeLessThanOrEqual(15);
      const before = await snapshot();
      const read = await service.get('qa-user', channelId);
      expect(read.configuration.spheres).toHaveLength(44);
      expect(read.configuration.lengths).toHaveLength(4);
      expect(read.configuration.rubrics).toHaveLength(31);
      const spheres = new Map(
        read.configuration.spheres.map((sphere) => [sphere.id, sphere]),
      );
      for (let i = 0; i < 44; i += 1) {
        expect(spheres.get(`sphere-${i}`)).toMatchObject({
          parentId: i < 10 ? null : `sphere-${i % 10}`,
          mediaPreferenceId: `media-${i % 12}`,
        });
      }
      for (let i = 0; i < 31; i += 1) {
        const rubric = read.configuration.rubrics.find(
          ({ id }) => id === `rubric-${i}`,
        );
        expect(rubric).toMatchObject({
          sphereId: `sphere-${i + 10}`,
          emojiIconId: `icon-${i}`,
        });
        expect(rubric?.lengthIds.toSorted()).toEqual(['long', 'short']);
      }

      const failure = new Error(
        'Synthetic failure after inserting all rubric links',
      );
      const failingDb = slowDb.$extends({
        query: {
          telegramAiPostingRubricLength: {
            async createMany({ args, query }) {
              const result = await query(args);
              expect(result.count).toBe(62);
              throw failure;
            },
          },
        },
      });
      const failingService = new TelegramAiPostingService(
        failingDb as unknown as PrismaService,
        membership,
        model,
      );
      const replacement = {
        configuration: {
          ...configuration,
          topic: 'Replacement editorial topic',
          rubrics: configuration.rubrics.map((rubric) => ({
            ...rubric,
            name: `Replacement ${rubric.name}`,
            lengthIds: ['medium', 'ultra-short'],
          })),
        },
        expectedConfigurationVersion: saved.configurationVersion,
      };
      await expect(
        failingService.save('qa-user', channelId, replacement),
      ).rejects.toBe(failure);
      expect(await snapshot()).toEqual(before);

      const retried = await service.save('qa-user', channelId, replacement);
      expect(retried.configurationVersion).toBe(saved.configurationVersion + 1);
      const updated = await service.get('qa-user', channelId);
      expect(updated.configuration.topic).toBe('Replacement editorial topic');
      expect(updated.configuration.rubrics).toHaveLength(31);
      const updatedRubric = updated.configuration.rubrics.find(
        ({ id }) => id === 'rubric-30',
      );
      expect(updatedRubric).toMatchObject({
        name: 'Replacement Rubric 30',
        emojiIconId: 'icon-30',
      });
      expect(updatedRubric?.lengthIds.toSorted()).toEqual([
        'medium',
        'ultra-short',
      ]);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
    }
  });
});
