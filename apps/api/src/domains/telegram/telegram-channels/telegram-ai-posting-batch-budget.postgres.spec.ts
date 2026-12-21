import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { AiAdmissionService, type AiExecutionRequest } from '../../operations/ai/ai-admission.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { AiDeploymentConfig } from '../../operations/ai/ai-deployment-config.service';
import { AiProvider } from '../../operations/ai/ai-provider';
import { AiSettlementService } from '../../operations/ai/ai-settlement.service';
import { AiModelRegistry } from '../../operations/ai/ai-model-registry';
import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';

const connectionString = process.env.AI_USAGE_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('manual Autopilot batch allocations in PostgreSQL', () => {
  it.each([
    { total: '8', slice: 300, count: 10, spentBeforeCall: '1.9455', approved: false },
    { total: '9', slice: 900, count: 80, spentBeforeCall: '7.5705', approved: true },
  ])('accounts for $$total of permitted slices and guards paid dispatch', async ({
    total, slice, count, spentBeforeCall, approved,
  }) => {
    if (new URL(connectionString!).hostname !== '127.0.0.1')
      throw new Error('Batch budget integration requires a 127.0.0.1 database');
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const workspaceId = randomUUID();
    try {
      await prisma.workspace.create({ data: { id: workspaceId, name: 'Batch budget QA' } });
      const channels = await Promise.all(['Листівки привітання щодня', 'Жіноча сила🍃', 'Улюблені листівки'].map(async (title, index) => {
        const channel = await prisma.telegramChannel.create({ data: { workspaceId, title: approved ? title : String(index) } });
        await prisma.telegramAiPostingSettings.create({
          data: {
            workspaceId, telegramChannelId: channel.id, autopilotEnabled: true,
            mode: 'AUTOPILOT', configuration: {},
          },
        });
        return channel.id;
      }));
      const batchId = randomUUID();
      const deployment = new AiDeploymentConfig({
        get(key: string) {
          if (key === 'INTERNAL_AI_CAPPED_BATCH_ENABLED') return 'true';
          if (key === 'INTERNAL_AI_APPROVED_18_DOLLAR_BATCH' && approved)
            return JSON.stringify({
              workspaceId, batchId, dailyChannelId: channels[0], womenChannelId: channels[1], expiresAt: new Date(Date.now() + 60000).toISOString(),
            });
        },
      } as never);
      const service = new TelegramAiPostingAutopilotSettingsService(prisma as never, {
        require: () => Promise.resolve({ workspaceId }),
      } as never, deployment);
      const request = (channelId: string, spendLimitCents: number) =>
        service.requestBatch('actor', channelId, { count, batchId, spendLimitCents });
      const results = await Promise.allSettled(channels.map((id) => request(id, slice)));
      const denied = results.flatMap((result, index) => result.status === 'rejected' ? [index] : []);
      expect(denied).toHaveLength(approved ? 2 : 1);
      expect(results[denied[0]]).toMatchObject({
        reason: expect.objectContaining({ message: approved ? 'AI_POSTING_BATCH_POSTCARD_UNSUPPORTED' : 'AI_BUDGET_EXHAUSTED' }),
      });
      if (approved)
        expect(results[2]).toMatchObject({ reason: expect.objectContaining({ message: 'AI_POSTING_BATCH_APPROVAL_REQUIRED' }) });
      for (const index of denied) {
        const pending = await prisma.telegramAiPostingSettings.findUniqueOrThrow({
          where: { telegramChannelId: channels[index] },
        });
        expect(pending).toMatchObject({ autopilotEnabled: true, autopilotLastSummary: null, autopilotNextRunAt: null, autopilotCappedNextRunAt: null });
      }
      const channelId = channels.find((_, index) => !denied.includes(index))!;
      if (!approved)
        await expect(request(channels[denied[0]], 200)).resolves.toMatchObject({ queued: true });
      await expect(request(channelId, slice)).rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_ALREADY_REQUESTED');
      expect(await prisma.telegramAiPostingAutopilotRun.count({ where: { workspaceId, status: 'QUEUED' } })).toBe(approved ? 1 : 3);
      const group = await prisma.aiBudgetPeriod.findFirstOrThrow({
        where: { workspaceId, scope: `BATCH_GROUP:${batchId}` },
      });
      expect(group.spent.toString()).toBe(total);

      // Leave exactly one full-context reservation of $0.3045 available.
      const run = await prisma.telegramAiPostingAutopilotRun.findFirstOrThrow({
        where: { workspaceId, telegramChannelId: channelId },
      });
      // A rolled-back worker has only the ordinary deadline in its due predicate.
      expect(await prisma.telegramAiPostingSettings.count({
        where: { workspaceId, autopilotEnabled: true, autopilotNextRunAt: { lte: new Date() } },
      })).toBe(0);
      expect(await prisma.telegramAiPostingSettings.count({
        where: { workspaceId, autopilotEnabled: true, autopilotCappedNextRunAt: { lte: new Date() } },
      })).toBe(approved ? 1 : 3);
      await expect(prisma.telegramAiPostingSettings.update({
        where: { telegramChannelId: channelId },
        data: { autopilotNextRunAt: new Date(), autopilotLastSummary: {} },
      })).rejects.toThrow('TelegramAiPostingSettings_exclusive_due');
      const queued = await prisma.telegramAiPostingSettings.findUniqueOrThrow({ where: { telegramChannelId: channelId } });
      expect(queued.autopilotLastSummary).toMatchObject({ cappedBatchRequest: { runId: run.id } });

      const originalOwner = randomUUID();
      await prisma.telegramAiPostingSettings.update({
        where: { telegramChannelId: channelId },
        data: { autopilotLeaseOwner: originalOwner, autopilotCappedLeaseExpiresAt: new Date(Date.now() + 120000) },
      });
      expect(await prisma.telegramAiPostingSettings.count({
        where: { workspaceId, telegramChannelId: channelId, autopilotLeaseExpiresAt: { gt: new Date() } },
      })).toBe(0);
      await prisma.telegramAiPostingAutopilotRun.update({
        where: { id: run.id }, data: { status: 'RUNNING', generationLeaseOwner: originalOwner },
      });
      await prisma.aiBudgetPeriod.updateMany({
        where: { workspaceId, scope: run.id }, data: { spent: spentBeforeCall },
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
      const requestAi = (autopilotLeaseOwner = originalOwner): AiExecutionRequest => ({
        userId: 'actor', workspaceId, businessObjectId: channelId, mode: 'AUTOMATIC',
        operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
        category: 'TELEGRAM_POSTING_TEXT', input: 'Synthetic caption', autopilotLeaseOwner,
        aiPosting: { channelId, autopilotRunId: run.id, postingMode: 'AUTOMATIC' },
      });
      const admissions = await Promise.allSettled([worker().admit(requestAi()), worker().admit(requestAi())]);
      expect(admissions.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(admissions.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: expect.objectContaining({ message: 'AI_BUDGET_EXHAUSTED' }),
      });
      const admitted = admissions.find((entry) => entry.status === 'fulfilled')!.value;
      const provider = new AiProvider({ key: () => 'test' } as never, registry);
      expect(admitted.operation.reservedCost.toString()).toBe('0.3045');
      const fetch = jest.spyOn(global, 'fetch').mockImplementationOnce(async (url, init) => {
        expect(String(url)).toMatch(/\/responses$/);
        expect(JSON.parse(String(init?.body))).toMatchObject({
          model: 'gpt-5.4-mini-2026-03-17', max_output_tokens: 1000, tools: [], service_tier: 'default',
          truncation: 'disabled', reasoning: { effort: 'none' },
        });
        return Response.json({
          model: 'gpt-5.4-mini-2026-03-17', status: 'completed',
          usage: { input_tokens: 8000, output_tokens: 1000, total_tokens: 9000 },
          output: [{ content: [{ type: 'output_text', text: '{"reply":"Caption"}' }] }],
        });
      });
      const execute = () => provider.execute('caption', {
        ...admitted.config,
        dispatchDeadlineAt: admitted.operation.deadlineAt,
        dispatchCapped: (send) => worker().dispatchCappedOperation(admitted.operation, originalOwner, send),
      });
      try {
        let dispatch: ReturnType<typeof execute>;
        if (approved) {
          dispatch = execute();
        } else {
          // Race a dispatch that already reserved its cost against closure under the same lock.
          ({ dispatch } = await prisma.$transaction(async (tx) => {
            await acquirePostgresTransactionLock(tx, `internal-ai:${workspaceId}`);
            const waiting = execute();
            await tx.aiBudgetPeriod.update({ where: { id: group.id }, data: { periodEnd: new Date() } });
            return { dispatch: waiting };
          }));
        }
        const outcome = await dispatch;
        const settled = await new AiSettlementService(prisma as never, {} as never)
          .settle(admitted.operation, outcome);
        expect(fetch).toHaveBeenCalledTimes(approved ? 1 : 0);
        if (approved) {
          expect(settled.actualCost?.toString()).toBe('0.0105');
          expect(settled.reservedCost.minus(settled.actualCost!).toString()).toBe('0.294');
        } else {
          expect(settled).toMatchObject({ pricingStatus: 'NOT_SENT', errorCategory: 'AI_BATCH_BUDGET_UNAVAILABLE' });
          expect(settled.actualCost).toBeNull();
        }
      } finally {
        fetch.mockRestore();
      }
      if (approved) {
        const replacementOwner = randomUUID();
        const staleRequest = requestAi();
        let stale!: Promise<PromiseSettledResult<unknown>>;
        await prisma.$transaction(async (tx) => {
          await acquirePostgresTransactionLock(tx, `internal-ai:${workspaceId}`);
          stale = Promise.allSettled([worker().admit(staleRequest)]).then(([result]) => result);
          await tx.telegramAiPostingSettings.update({
            where: { telegramChannelId: channelId },
            data: { autopilotCappedLeaseExpiresAt: new Date(0) },
          });
          const claimed = await tx.telegramAiPostingSettings.updateMany({
            where: { workspaceId, telegramChannelId: channelId, autopilotCappedLeaseExpiresAt: { lte: new Date() } },
            data: { autopilotLeaseOwner: replacementOwner, autopilotCappedLeaseExpiresAt: new Date(Date.now() + 120000) },
          });
          expect(claimed.count).toBe(1);
        });
        await expect(stale).resolves.toMatchObject({
          status: 'rejected', reason: expect.objectContaining({ message: 'AI_BATCH_BUDGET_LEASE_LOST' }),
        });
        // Even the new lease owner may not send work for a run started by the previous owner.
        await expect(worker().admit(requestAi(replacementOwner))).rejects.toThrow('AI_BATCH_BUDGET_UNAVAILABLE');
      }
      expect(await prisma.aiOperation.count({ where: { workspaceId } })).toBe(1);
    } finally {
      await prisma.telegramAiPostingAutopilotRun.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
      await prisma.$disconnect();
    }
  });
});
