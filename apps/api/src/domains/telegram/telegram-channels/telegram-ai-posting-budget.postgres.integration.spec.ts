import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  AiAdmissionService,
  type AiExecutionRequest,
} from '../../operations/ai/ai-admission.service';
import { AiModelRegistry } from '../../operations/ai/ai-model-registry';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';

const url = process.env.AI_POSTING_GUARDS_TEST_DATABASE_URL;
(url ? describe : describe.skip)(
  'AI Posting draft budget on PostgreSQL',
  () => {
    it('creates a synthetic draft and rejects the next paid generation when the channel budget is exhausted', async () => {
      const parsed = new URL(url!);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
        !parsed.pathname.startsWith('/ai_posting_guards_qa_')
      )
        throw new Error(
          'A local ai_posting_guards_qa_* scratch database is required',
        );
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
      const workspaceId = `draft-qa-${randomUUID()}`;
      const registry = new AiModelRegistry();
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'Synthetic draft QA' },
        });
        const channel = await db.telegramChannel.create({
          data: {
            workspaceId,
            title: 'Synthetic test channel',
            language: 'en',
          },
        });
        await db.telegramAiPostingSettings.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            aiDailyBudget: '0.5',
            aiDailyBudgetEnabled: true,
            configuration: { language: 'en', imageMode: 'ai' },
          },
        });
        await db.aiWorkspaceConfig.create({
          data: { workspaceId, enabled: true, aiPostingUnlimited: true },
        });
        for (const category of [
          'TELEGRAM_POSTING_PLAN',
          'TELEGRAM_POSTING_TEXT',
          'TELEGRAM_POSTING_REVIEW',
          'TELEGRAM_POSTING_IMAGE',
        ] as const) {
          const config = registry.category(category);
          await db.aiCategoryConfig.create({
            data: {
              workspaceId,
              category,
              modelId: config.modelId,
              enabled: true,
              maxInputTokens: config.maxInputTokens,
              maxOutputTokens: config.maxOutputTokens,
              timeoutMs: config.timeoutMs,
              concurrencyLimit: config.concurrencyLimit,
            },
          });
        }
        const admission = new AiAdmissionService(
          db as unknown as PrismaService,
          registry,
          {
            enabled: true,
            configured: true,
            usageSource: 'LOCAL_UNSYNCED',
          } as never,
        );
        let planTopic = 'Synthetic topic';
        const execute = async (request: AiExecutionRequest) => {
          const { operation } = await admission.admit(request);
          const done = await db.aiOperation.update({
            where: { id: operation.id },
            data: { status: 'SUCCEEDED' },
          });
          const reply =
            request.category === 'TELEGRAM_POSTING_PLAN'
              ? JSON.stringify({ topics: [planTopic] })
              : request.category === 'TELEGRAM_POSTING_REVIEW'
                ? '{"approved":true,"reasons":[]}'
                : '{"title":"Synthetic title","text":"Synthetic draft text","imagePrompt":"Synthetic illustration"}';
          return {
            operation: { ...done, actualCost: null },
            result: { reply },
            replayed: false,
          };
        };
        const images = {
          prepareChannelAvatar: () => Promise.resolve(null),
          prepareReferenceSheet: () =>
            Promise.resolve({ image: null, failed: false }),
          resolve: async (input: {
            aiPosting: AiExecutionRequest['aiPosting'];
          }) => {
            await execute({
              userId: 'synthetic',
              workspaceId,
              category: 'TELEGRAM_POSTING_IMAGE',
              mode: 'MANUAL',
              operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
              input: 'synthetic image',
              businessObjectId: channel.id,
              aiPosting: input.aiPosting,
            });
            return {
              image: { url: 'https://example.test/synthetic.jpg' },
              readiness: 'READY',
            };
          },
        };
        const generator = new TelegramAiPostingGeneratorService(
          db as unknown as PrismaService,
          {
            resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
          } as never,
          { execute } as never,
          {
            collect: () =>
              Promise.resolve({
                editorialProfile: { language: 'English' },
                history: [],
                existingPosts: [],
                sourceContexts: [],
                imageCandidates: [],
                sourceRefs: [],
                sourceDiagnostics: [],
              }),
          } as never,
          {
            read: () => Promise.resolve({ schedule: null, hypotheses: [] }),
          } as never,
          images as never,
          {
            publishingCapabilitiesForChannel: () =>
              Promise.resolve({ captionLengthMax: 1024 }),
          } as never,
        );
        const first = await generator.generate('synthetic', channel.id, 1);
        expect(first.generated).toHaveLength(1);
        const daily = await db.aiBudgetPeriod.findFirstOrThrow({
          where: {
            workspaceId,
            scope: `TELEGRAM_CHANNEL:${channel.id}`,
            period: 'DAY',
          },
        });
        await db.telegramAiPostingSettings.update({
          where: { telegramChannelId: channel.id },
          data: { aiDailyBudget: daily.reserved },
        });
        await expect(
          generator.generate('synthetic', channel.id, 1),
        ).rejects.toThrow('AI_POSTING_CHANNEL_DAILY_BUDGET_EXHAUSTED');
        expect(await db.aiOperation.count({ where: { workspaceId } })).toBe(4);
        // A retained legacy amount does not limit generation while its switch is off.
        await db.telegramAiPostingSettings.update({
          where: { telegramChannelId: channel.id },
          data: { aiDailyBudgetEnabled: false },
        });
        await db.aiOperation.updateMany({
          where: { workspaceId, category: 'TELEGRAM_POSTING_REVIEW' },
          data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
        });
        planTopic = 'Different synthetic topic';
        const unlimited = await generator.generate('synthetic', channel.id, 1);
        expect(unlimited.generated).toHaveLength(1);
        expect(await db.aiOperation.count({ where: { workspaceId } })).toBe(8);
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });
  },
);
