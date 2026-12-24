import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { TelegramSystemBotNotificationsService } from '../telegram-system-bot/telegram-system-bot-notifications.service';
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
      data: { name: 'Report fixture', telegramNotificationChatId: '-100123' },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'admin' },
      });
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId: workspace.id,
          title: 'Editorial <News> & updates',
          organicBotPublicationNotificationsEnabled: true,
        },
      });
      const [organic, vp, uncertain, incomplete, rejected] = await Promise.all(
        [
          'Organic <b> & copy',
          'VP',
          'Uncertain notification',
          'No receipt',
          'Rejected notification',
        ].map(async (title) =>
          db.telegramManagedPost.create({
            data: {
              workspaceId: workspace.id,
              telegramChannelId: channel.id,
              assignedMemberId: member.id,
              title,
              status: 'PUBLISHED',
              telegramMessageIds: ['41'],
              telegramMessageUrls: ['https://t.me/editorial/41?x=1&y=2'],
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
                  sourceId: 'sender <bot> & team',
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
      const sendSystemMessage = jest.fn(({ text }: { text: string }) => {
        if (text.includes('Uncertain notification'))
          return Promise.reject(
            new Error('Response lost after sending custom emoji'),
          );
        if (text.includes('Rejected notification'))
          return Promise.reject(
            new TelegramBotApiError(
              'Bad Request: chat not found',
              'PERMANENT',
              {
                explicitRejected: true,
                errorCode: 400,
              },
            ),
          );
        const organicAttempts = sendSystemMessage.mock.calls.filter(([input]) =>
          input.text.includes('Organic'),
        ).length;
        if (organicAttempts === 1)
          return Promise.reject(
            new TelegramBotApiError('rate limited', 'TRANSIENT', {
              explicitRejected: true,
              errorCode: 429,
              retryAfterSeconds: 600,
            }),
          );
        if (organicAttempts === 2)
          return Promise.reject(
            new TelegramBotApiError('custom emoji rejected', 'PERMANENT', {
              explicitRejected: true,
              errorCode: 400,
            }),
          );
        return Promise.resolve({ status: 'SENT' });
      });
      const notifications = new TelegramSystemBotNotificationsService(
        db as never,
        { sendSystemMessage } as never,
      );
      const modules = { resolve: () => Promise.resolve(notifications) };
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
        sendSystemMessage.mock.calls
          .map(([{ text }]) => text.split('\n')[1])
          .sort(),
      ).toEqual([
        'Organic &lt;b&gt; &amp; copy',
        'Rejected notification',
        'Uncertain notification',
      ]);
      const fallback =
        '✅ Опубліковано · Editorial &lt;News&gt; &amp; updates\nOrganic &lt;b&gt; &amp; copy\n' +
        '📅 Заплановано: 2026-12-21T09:00:00.000Z\n🕒 Опубліковано: 2026-12-21T09:00:01.000Z\n' +
        '🤖 Транспорт: Bot API (sender &lt;bot&gt; &amp; team)\n🔗 https://t.me/editorial/41?x=1&amp;y=2';
      const premium = fallback
        .replace('✅', '<tg-emoji emoji-id="5843474658870960603">✅</tg-emoji>')
        .replace('📅', '<tg-emoji emoji-id="5843762365845217237">📅</tg-emoji>')
        .replace('🕒', '<tg-emoji emoji-id="5843798615369196160">🕒</tg-emoji>')
        .replace('🤖', '<tg-emoji emoji-id="5841408573443154005">🤖</tg-emoji>')
        .replace(
          '🔗',
          '<tg-emoji emoji-id="5843659406889197970">🔗</tg-emoji>',
        );
      expect(sendSystemMessage).toHaveBeenCalledWith({
        chatId: '-100123',
        text: premium,
        parseMode: 'HTML',
      });
      const pending = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: organic.id },
      });
      expect(
        pending.organicBotPublicationReportDueAt!.getTime(),
      ).toBeGreaterThanOrEqual(now.getTime() + 600_000);
      const later = new Date(now.getTime() + 900_000);
      await first.processDue(later);
      await second.processDue(later);
      expect(sendSystemMessage).toHaveBeenCalledTimes(5);
      expect(sendSystemMessage).toHaveBeenLastCalledWith({
        chatId: '-100123',
        text: fallback,
        parseMode: 'HTML',
      });
      const settled = await db.telegramManagedPost.findMany({
        where: {
          id: {
            in: [vp.id, uncertain.id, incomplete.id, organic.id, rejected.id],
          },
        },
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
