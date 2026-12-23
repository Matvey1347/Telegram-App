import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramAiPostingAutopilotRetentionService } from './telegram-ai-posting-autopilot-retention.service';

const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;
(url ? describe : describe.skip)(
  'autopilot history retention in PostgreSQL',
  () => {
    it('deletes finished runs older than 90 days with their children and keeps unfinished attempts', async () => {
      const target = new URL(url!);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
        !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
      )
        throw new Error('A disposable localhost test database is required');
      const db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
      const marker = `ZZ-368-${randomUUID()}`;
      const now = new Date();
      const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
      const later = new Date(now.getTime() + 60_000);
      type Delivery = {
        status: string;
        attempts?: number;
        nextAttemptAt?: Date;
        claimExpiresAt?: Date;
      };
      const run = (
        name: string,
        options: {
          status?: string;
          days?: number;
          report?: string;
          delivery?: Delivery;
          channelId?: string;
        } = {},
      ) => {
        const status = options.status ?? 'COMPLETED';
        const createdAt = ago(options.days ?? 91);
        return db.telegramAiPostingAutopilotRun.create({
          data: {
            workspaceId: marker,
            telegramChannelId: options.channelId ?? marker,
            settingsVersion: 1,
            trigger: name,
            status,
            createdAt,
            completedAt: status === 'RUNNING' ? null : createdAt,
            stages: {
              create: {
                stage: 'REPORT',
                status: options.report ?? 'COMPLETED',
              },
            },
            ...(options.delivery && {
              notificationDeliveries: {
                create: {
                  workspaceId: marker,
                  memberId: marker,
                  channelId: marker,
                  eventKey: 'RUN_SUMMARY',
                  transport: 'TELEGRAM',
                  telegramMessage: marker,
                  ...options.delivery,
                },
              },
            }),
          },
        });
      };
      const mine = { workspaceId: marker };
      const workspace = await db.workspace.create({ data: { name: marker } });
      try {
        const enabled = await db.telegramChannel.create({
          data: { workspaceId: workspace.id, title: marker },
        });
        await db.telegramAiPostingSettings.create({
          data: {
            workspaceId: workspace.id,
            telegramChannelId: enabled.id,
            autopilotEnabled: true,
            configuration: {},
          },
        });
        await Promise.all([
          run('kept-deferred', { report: 'DEFERRED', channelId: enabled.id }),
          run('kept-late-send', {
            delivery: { status: 'SENDING', claimExpiresAt: ago(0.01) },
          }),
          ...[
            'COMPLETED',
            'PARTIAL',
            'CRITICAL_COVERAGE',
            'FAILED',
            'STOPPED',
          ].map((status) => run(`gone-${status}`, { status })),
          run('gone-deferred', { report: 'DEFERRED' }),
          run('gone-sent', { delivery: { status: 'SENT' } }),
          run('gone-exhausted', {
            delivery: { status: 'FAILED', attempts: 3 },
          }),
          run('gone-dead-claim', {
            delivery: { status: 'SENDING', claimExpiresAt: ago(90) },
          }),
          run('kept-running', { status: 'RUNNING' }),
          run('kept-recent', { days: 89 }),
          run('kept-report', { report: 'PENDING' }),
          run('kept-attached', { report: 'ATTACHED' }),
          run('kept-retry', {
            delivery: { status: 'FAILED', attempts: 1, nextAttemptAt: later },
          }),
          run('kept-sending', {
            delivery: { status: 'SENDING', claimExpiresAt: later },
          }),
        ]);
        const service = new TelegramAiPostingAutopilotRetentionService(
          db as never,
        );

        await expect(service.cleanup(now)).resolves.toBeGreaterThanOrEqual(9);

        const left = await db.telegramAiPostingAutopilotRun.findMany({
          where: mine,
          select: { trigger: true },
        });
        expect(left.map(({ trigger }) => trigger).sort()).toEqual([
          'kept-attached',
          'kept-deferred',
          'kept-late-send',
          'kept-recent',
          'kept-report',
          'kept-retry',
          'kept-running',
          'kept-sending',
        ]);
        await expect(
          db.telegramAiPostingAutopilotStage.count({ where: { run: mine } }),
        ).resolves.toBe(8);
        await expect(
          db.telegramAiPostingNotificationDelivery.count({ where: mine }),
        ).resolves.toBe(3);
      } finally {
        await db.telegramAiPostingAutopilotRun.deleteMany({ where: mine });
        await db.workspace.delete({ where: { id: workspace.id } });
        await db.$disconnect();
      }
    });
  },
);
