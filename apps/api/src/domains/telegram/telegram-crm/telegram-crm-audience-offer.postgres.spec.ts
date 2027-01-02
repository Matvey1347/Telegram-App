import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';

const database =
  process.env.CRM_TAG_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/(_qa_|_test$)/.test(target.pathname)
  ) {
    throw new Error(
      'CRM audience tests require an isolated local test database',
    );
  }
}

(database ? describe : describe.skip)(
  'audience price snapshots on PostgreSQL',
  () => {
    it('uses the closest eligible view snapshot when historical pricing is unavailable', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-audience-${randomUUID()}`;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ audience test' },
        });
        const channel = await db.telegramChannel.create({
          data: {
            workspaceId,
            title: 'Перший',
            internalCpm: 200,
            adBaseCpm: 400,
            adBaseCurrency: 'UAH',
          },
        });
        const post = await db.telegramPost.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            telegramMessageId: '1',
            postDate: new Date('2025-01-03T00:00:00Z'),
          },
        });
        await db.telegramPostMetricSnapshot.create({
          data: {
            telegramPostId: post.id,
            viewsCount: 1000,
            collectedAt: new Date('2025-01-05T00:00:00Z'),
          },
        });
        const pricing = {
          windowsForChannels: jest
            .fn()
            .mockResolvedValue(
              new Map([
                [
                  channel.id,
                  { h48: { expectedViews: 500, postsSampleCount: 0 } },
                ],
              ]),
            ),
        };
        const service = new TelegramCrmAudienceOfferService(
          db as never,
          pricing as never,
        );
        await expect(
          service.classify(
            workspaceId,
            'Перший — 205 грн\nРеклама на 48 годин',
            new Date('2025-01-01T10:00:00Z'),
          ),
        ).resolves.toEqual({
          side: 'внут',
          currentCpm: true,
          approximateViews: true,
        });
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });
  },
);
