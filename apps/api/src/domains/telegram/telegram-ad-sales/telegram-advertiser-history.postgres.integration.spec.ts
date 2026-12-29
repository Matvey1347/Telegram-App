import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

(url ? it : it.skip)(
  'recovers only unambiguous client invites from legacy posts in this workspace',
  async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspaceId = randomUUID();
    const other = randomUUID();
    const userId = randomUUID();
    const invite = 'https://t.me/+Private_Invite';
    // rename reads the real clock, so the planned placement must still be ahead.
    const now = new Date();
    const day = (offset: number) =>
      new Date(now.getTime() + offset * 86_400_000);
    const usedAt = day(-3);
    const plannedAt = day(1);
    const channels = new TelegramAdvertiserChannelsService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      { read: () => Promise.resolve(null) } as never,
    );
    try {
      await db.user.create({
        data: {
          id: userId,
          email: userId + '@example.com',
          name: 'Seller',
          passwordHash: 'test',
        },
      });
      await db.workspace.createMany({
        data: [workspaceId, other].map((id) => ({ id, name: id })),
      });
      const client = await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'Current' },
      });
      const channel = await channels.create(userId, client.id, {
        title: 'Client channel',
        url: invite,
      });
      const list = async () => (await channels.list(userId, client.id, now))[0];
      for (const scope of [workspaceId, other]) {
        const member = await db.workspaceMember.create({
          data: { workspaceId: scope, userId },
        });
        const own = await db.telegramChannel.create({
          data: { workspaceId: scope, title: 'Publisher' },
        });
        const old = await db.telegramAdvertiser.create({
          data: { workspaceId: scope, displayName: 'Original' },
        });
        const sale = await db.telegramAdSale.create({
          data: {
            workspaceId: scope,
            advertiserId: old.id,
            advertiserName: 'Original',
            settlementCurrency: 'UAH',
            status: 'RESERVED',
          },
        });
        const place = async (at: Date, text: string, button?: string) => {
          const post = await db.telegramManagedPost.create({
            data: {
              workspaceId: scope,
              telegramChannelId: own.id,
              assignedMemberId: member.id,
              title: 'Ad',
              text,
              buttonRows: button ? [[{ text: 'Join', url: button }]] : [],
            },
          });
          await db.telegramAdSalePlacement.create({
            data: {
              workspaceId: scope,
              telegramChannelId: own.id,
              telegramAdSaleId: sale.id,
              managedPostId: post.id,
              status: at > now ? 'SCHEDULED' : 'PUBLISHED',
              scheduledAt: at,
              publishedAt: at > now ? null : at,
              timezone: 'UTC',
              pricingMode: 'FIXED',
              expectedViews: 0,
              recommendedPrice: 0,
              minimumPrice: 0,
              agreedPrice: 0,
              currency: 'UAH',
            },
          });
        };
        if (scope === other) await place(day(-1), invite);
        else {
          await place(usedAt, '👉**' + invite + '**');
          await place(day(-2), invite + '2');
          await place(day(-1), invite + ' https://t.me/+Other');
          await place(plannedAt, 'Join', invite);
        }
      }
      const dates = {
        lastUsedAt: usedAt.toISOString(),
        plannedAt: plannedAt.toISOString(),
      };
      expect(await list()).toMatchObject({ ...dates, links: [dates] });
      expect(
        await channels.rename(userId, client.id, channel.id, 'Renamed'),
      ).toMatchObject(dates);
      const duplicate = await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: 'Duplicate' },
      });
      await channels.create(userId, duplicate.id, {
        title: 'Another channel',
        url: invite,
      });
      expect(await list()).toMatchObject({ lastUsedAt: null, plannedAt: null });
    } finally {
      await db.telegramManagedPost.deleteMany({
        where: { workspaceId: { in: [workspaceId, other] } },
      });
      await db.workspace.deleteMany({
        where: { id: { in: [workspaceId, other] } },
      });
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  },
);
