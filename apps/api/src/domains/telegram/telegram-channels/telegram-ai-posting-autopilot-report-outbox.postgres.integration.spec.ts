import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { AutopilotReportOutbox } from './telegram-ai-posting-autopilot-report-outbox';

const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;
(url ? describe : describe.skip)('held autopilot reports in PostgreSQL', () => {
  it('sums a held run into the next report once and releases a held run', async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspace = await db.workspace.create({
      data: { name: `autopilot-report-${randomUUID()}` },
    });
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Report test' },
      });
      const finished = (generated: number, topUpPending: boolean) =>
        db.telegramAiPostingAutopilotRun.create({
          data: {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            settingsVersion: 1,
            trigger: 'SCHEDULED',
            status: 'COMPLETED',
            summary: {
              generated, topUpPending, errors: [], scheduled: 0, scheduleMode: 'NO_SCHEDULE',
              costs: { text: '0.01' }, unknownCosts: 0,
            },
            stages: {
              create: { stage: 'REPORT', status: 'PENDING', metadata: { batchId: randomUUID() } },
            },
          },
        });
      const emit = jest.fn().mockResolvedValue(true);
      const outbox = new AutopilotReportOutbox(db as never, {
        emitCombinedRunSummary: emit,
      } as never);
      await finished(2, true);
      await outbox.flush();
      expect(emit).not.toHaveBeenCalled();
      await finished(3, false);
      await outbox.flush();
      expect(emit.mock.calls[0][1][0].result).toMatchObject({ generated: 5, costs: { text: '0.02' } });
      await finished(4, true);
      await outbox.flush();
      await outbox.release(workspace.id, channel.id);
      await outbox.flush();
      expect(emit.mock.calls[1][1][0].result.generated).toBe(4);
      const stages = await db.telegramAiPostingAutopilotStage.findMany({
        where: { run: { workspaceId: workspace.id } },
      });
      expect(stages.map(({ status }) => status)).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  });
});
