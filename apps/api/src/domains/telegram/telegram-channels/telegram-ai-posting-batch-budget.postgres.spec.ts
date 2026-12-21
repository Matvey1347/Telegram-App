import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { AiAdmissionService, type AiExecutionRequest } from '../../operations/ai/ai-admission.service';
import { AiModelRegistry } from '../../operations/ai/ai-model-registry';
import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';

const connectionString = process.env.AI_USAGE_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('manual Autopilot batch allocations in PostgreSQL', () => {
  it('keeps three parallel channel allocations at or below $8 and rolls back a refusal', async () => {
    if (new URL(connectionString!).hostname !== '127.0.0.1')
      throw new Error('Batch budget integration requires a 127.0.0.1 database');
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const workspaceId = randomUUID();
    try {
      await prisma.workspace.create({ data: { id: workspaceId, name: 'Batch budget QA' } });
      const channels = await Promise.all(['One', 'Two', 'Three'].map(async (title) => {
        const channel = await prisma.telegramChannel.create({ data: { workspaceId, title } });
        await prisma.telegramAiPostingSettings.create({
          data: {
            workspaceId, telegramChannelId: channel.id, autopilotEnabled: true,
            mode: 'AUTOPILOT', configuration: {},
          },
        });
        return channel.id;
      }));
      const service = new TelegramAiPostingAutopilotSettingsService(prisma as never, {
        require: () => Promise.resolve({ workspaceId }),
      } as never, { postingCappedBatchEnabled: true } as never);
      const batchId = randomUUID();
      const request = (channelId: string, spendLimitCents: number) =>
        service.requestBatch('actor', channelId, { count: 10, batchId, spendLimitCents });
      const results = await Promise.allSettled(channels.map((id) => request(id, 300)));
      const denied = results.flatMap((result, index) => result.status === 'rejected' ? [index] : []);
      expect(denied).toHaveLength(1);
      expect(results[denied[0]]).toMatchObject({
        reason: expect.objectContaining({ message: 'AI_BUDGET_EXHAUSTED' }),
      });
      const pending = await prisma.telegramAiPostingSettings.findUniqueOrThrow({
        where: { telegramChannelId: channels[denied[0]] },
      });
      expect(pending).toMatchObject({ autopilotEnabled: true, autopilotLastSummary: null, autopilotNextRunAt: null });
      await expect(request(channels[denied[0]], 200)).resolves.toMatchObject({ queued: true });
      await expect(request(channels[denied[0]], 200)).rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_ALREADY_REQUESTED');
      expect(await prisma.telegramAiPostingAutopilotRun.count({ where: { workspaceId, status: 'QUEUED' } })).toBe(3);
      const group = await prisma.aiBudgetPeriod.findFirstOrThrow({
        where: { workspaceId, scope: `BATCH_GROUP:${batchId}` },
      });
      expect(group.spent.toString()).toBe('8');

      // Leave exactly $0.0105 available below the $2.25 dispatch ceiling of a $3 allocation.
      const channelId = channels.find((_, index) => index !== denied[0])!;
      const run = await prisma.telegramAiPostingAutopilotRun.findFirstOrThrow({
        where: { workspaceId, telegramChannelId: channelId },
      });
      await prisma.telegramAiPostingAutopilotRun.update({ where: { id: run.id }, data: { status: 'RUNNING' } });
      await prisma.aiBudgetPeriod.updateMany({
        where: { workspaceId, scope: run.id }, data: { spent: '2.2395' },
      });
      await prisma.aiWorkspaceConfig.create({
        data: { workspaceId, enabled: true, automaticEnabled: true, aiPostingUnlimited: true },
      });
      await prisma.aiCategoryConfig.create({
        data: {
          workspaceId, category: 'TELEGRAM_POSTING_TEXT', modelId: 'gpt-5.4-mini-2026-03-17',
          enabled: true, automaticEnabled: true, maxInputTokens: 8000, maxOutputTokens: 1000, timeoutMs: 30000, concurrencyLimit: 4,
        },
      });
      const registry = new AiModelRegistry();
      const worker = () => new AiAdmissionService(prisma as never, registry, {
        enabled: true, configured: true, usageSource: 'PRODUCTION',
      } as never);
      const requestAi = (): AiExecutionRequest => ({
        userId: 'actor', workspaceId, businessObjectId: channelId, mode: 'AUTOMATIC',
        operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
        category: 'TELEGRAM_POSTING_TEXT', input: 'Synthetic caption',
        aiPosting: { channelId, autopilotRunId: run.id, postingMode: 'AUTOMATIC' },
      });
      const admissions = await Promise.allSettled([worker().admit(requestAi()), worker().admit(requestAi())]);
      expect(admissions.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(admissions.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: expect.objectContaining({ message: 'AI_BUDGET_EXHAUSTED' }),
      });
      expect(await prisma.aiOperation.count({ where: { workspaceId } })).toBe(1);
    } finally {
      await prisma.telegramAiPostingAutopilotRun.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
      await prisma.$disconnect();
    }
  });
});
