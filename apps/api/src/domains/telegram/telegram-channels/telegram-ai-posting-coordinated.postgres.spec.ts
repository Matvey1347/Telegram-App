import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { dispatchDueAutopilotNotifications } from '../../operations/notifications/ai-posting-autopilot-delivery';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { TelegramAiPostingCoordinatedService } from './telegram-ai-posting-coordinated.service';

const databaseUrl = process.env.AI_POSTING_TEST_DATABASE_URL ?? '';
const local =
  /^postgres(?:ql)?:\/\/[^/]*@127\.0\.0\.1:\d+\/codex_ai_posting_test$/.test(
    databaseUrl,
  );

(local ? describe : describe.skip)('coordinated Autopilot persistence', () => {
  it('recovers five channel results and enqueues and sends one group report across restarts', async () => {
    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl }),
    });
    const workspace = await db.workspace.create({
      data: { name: 'Coordinated autopilot fixture' },
    });
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        passwordHash: 'fixture',
        name: 'Fixture Owner',
      },
    });
    try {
      await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
      });
      const channels = await Promise.all(
        [
          'Daily',
          'Favorites',
          'Women',
          'Technique',
          'Business',
          'Excluded',
        ].map((title) =>
          db.telegramChannel.create({
            data: { workspaceId: workspace.id, title },
          }),
        ),
      );
      await db.telegramAiPostingSettings.createMany({
        data: channels.map((channel) => ({
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          autopilotEnabled: true,
          mode: 'AUTOPILOT',
          configuration: {},
        })),
      });
      const day = (offset: number) =>
        new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
      const deployment = {
        coordinatedAutopilot: JSON.stringify({
          workspaceId: workspace.id,
          channelIds: channels.slice(0, 5).map(({ id }) => id),
          firstRunOn: day(-1),
          firstThrough: day(20),
        }),
      };
      const run = jest.fn(async () => ({
        status: 'COMPLETED',
        generated: 0,
        scheduled: 1,
        readyDrafts: 0,
        scheduleMode: 'LOCAL',
        coverageDays: 20,
        coveredThrough: day(20),
        openSlots: 1,
        errors: [],
      }));
      const modules = {
        registerRequestByContextId: jest.fn(),
        resolve: jest.fn(async () => ({ run })),
      };
      const worker = () =>
        new TelegramAiPostingCoordinatedService(
          db as never,
          modules as never,
          new TelegramAiPostingAutopilotNotificationService(
            db as never,
            modules as never,
          ),
          deployment as never,
        );
      for (let i = 0; i < 5; i++) await worker().processDue();

      await Promise.all([worker().processDue(), worker().processDue()]);
      expect(run).toHaveBeenCalledTimes(5);
      expect(run).not.toHaveBeenCalledWith(
        workspace.id,
        channels[5].id,
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
      expect(await worker().processDue()).toBeNull();

      const [delivery] =
        await db.telegramAiPostingNotificationDelivery.findMany({
          where: { workspaceId: workspace.id },
        });
      expect(delivery).toMatchObject({
        transport: 'TELEGRAM_GROUP',
        status: 'PENDING',
      });
      expect(delivery.telegramMessage).toContain('Автопилот · 5');
      expect(delivery.telegramMessage).toContain('вільні слоти · 1');
      expect(delivery.telegramMessage).toContain('$0.00');
      const send = jest.fn(async () => undefined);
      const dispatch = () =>
        dispatchDueAutopilotNotifications(
          db as never,
          1,
          {
            runId: delivery.runId,
            eventKey: delivery.eventKey,
            transport: delivery.transport,
          },
          send,
          jest.fn(),
          jest.fn(),
        );
      await Promise.all([dispatch(), dispatch()]);
      await dispatch();
      expect(send).toHaveBeenCalledTimes(1);
      expect(
        await db.telegramAiPostingNotificationDelivery.count({
          where: { workspaceId: workspace.id },
        }),
      ).toBe(1);
    } finally {
      await db.telegramAiPostingAutopilotRun.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  }, 30_000);
});
