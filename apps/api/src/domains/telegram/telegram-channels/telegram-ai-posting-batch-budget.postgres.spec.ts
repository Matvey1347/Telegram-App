import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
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
      } as never);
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
    } finally {
      await prisma.telegramAiPostingAutopilotRun.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
      await prisma.$disconnect();
    }
  });
});
