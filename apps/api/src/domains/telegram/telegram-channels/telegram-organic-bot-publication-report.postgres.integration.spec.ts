import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { TelegramOrganicBotPublicationReportService } from './telegram-organic-bot-publication-report.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Organic publication reports', () => {
  it('uses journal evidence, excludes linked VP, and retries only definite rejections', async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Publication tests require localhost');
    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    const user = await db.user.create({
      data: {
        email: 'organic-report@example.invalid',
        name: 'Reporter',
        passwordHash: 'unusable',
      },
    });
    const workspace = await db.workspace.create({
      data: { name: 'Report fixture' },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'admin' },
      });
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId: workspace.id,
          title: 'Editorial',
          organicBotPublicationNotificationsEnabled: true,
        },
      });
      const [organic, vp, uncertain, incomplete] = await Promise.all(
        ['Organic', 'VP', 'Uncertain notification', 'No receipt'].map(
          async (title) =>
            db.telegramManagedPost.create({
              data: {
                workspaceId: workspace.id,
                telegramChannelId: channel.id,
                assignedMemberId: member.id,
                title,
                status: 'PUBLISHED',
                telegramMessageIds: ['41'],
                organicBotPublicationReportDueAt: new Date(Date.now() - 1_000),
                organicBotPublicationAcceptedSlot: new Date(
                  '2026-12-21T09:00:00Z',
                ),
                sendOperations: {
                  create: {
                    workspaceId: workspace.id,
                    channelId: channel.id,
                    ordinal: 0,
                    payloadHash: 'a'.repeat(64),
                    status: title === 'No receipt' ? 'UNKNOWN' : 'ACKED',
                    sourceType: 'BOT',
                    sourceId: 'actual-sender',
                    messageIds: ['41'],
                    telegramPublishedAt: new Date('2026-12-21T09:00:01Z'),
                  },
                },
              },
            }),
        ),
      );
      await db.crossPromotionPlan.create({
        data: {
          workspaceId: workspace.id,
          createdByUserId: user.id,
          title: 'Direct VP',
          kind: 'DIRECT_MUTUAL',
          targets: [],
          publicationPost: {},
          scheduledAt: new Date(),
          placementPostIds: [
            { managedPostId: vp.id, telegramChannelId: channel.id },
          ],
        },
      });
      const sendToWorkspace = jest.fn((_workspaceId: string, text: string) => {
        if (text.includes('Uncertain notification'))
          return Promise.reject(new Error('Response lost'));
        if (
          sendToWorkspace.mock.calls.filter(([, copy]) =>
            copy.includes('\nOrganic\n'),
          ).length === 1
        )
          return Promise.reject(
            new TelegramBotApiError('rate limited', 'TRANSIENT', {
              explicitRejected: true,
              errorCode: 429,
              retryAfterSeconds: 600,
            }),
          );
        return Promise.resolve({ status: 'SENT' });
      });
      const modules = { resolve: () => Promise.resolve({ sendToWorkspace }) };
      const first = new TelegramOrganicBotPublicationReportService(
        db as never,
        modules as never,
      );
      const second = new TelegramOrganicBotPublicationReportService(
        db as never,
        modules as never,
      );
      const now = new Date();
      await Promise.all([first.processDue(now), second.processDue(now)]);
      expect(
        sendToWorkspace.mock.calls
          .map(([, text]) => text.split('\n')[1])
          .sort(),
      ).toEqual(['Organic', 'Uncertain notification']);
      expect(sendToWorkspace).toHaveBeenCalledWith(
        workspace.id,
        'Опубліковано · Editorial\nOrganic\nЗаплановано: 2026-12-21T09:00:00.000Z\n' +
          'Опубліковано: 2026-12-21T09:00:01.000Z\nТранспорт: Bot API (actual-sender)',
      );
      const pending = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: organic.id },
      });
      expect(
        pending.organicBotPublicationReportDueAt!.getTime(),
      ).toBeGreaterThanOrEqual(now.getTime() + 600_000);
      const later = new Date(now.getTime() + 900_000);
      await first.processDue(later);
      await second.processDue(later);
      expect(sendToWorkspace).toHaveBeenCalledTimes(3);
      const settled = await db.telegramManagedPost.findMany({
        where: { id: { in: [vp.id, uncertain.id, incomplete.id, organic.id] } },
      });
      expect(
        settled.every((post) => post.organicBotPublicationReportDueAt === null),
      ).toBe(true);
    } finally {
      await db.telegramManagedPost.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  });
});
