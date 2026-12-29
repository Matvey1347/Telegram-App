import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readChannelEstimates } from './dashboard-comparison-estimate';
import {
  readAudienceMovement,
  readReachObservations,
} from './dashboard-comparison-observations';

const connectionString = process.env.DASHBOARD_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('dashboard native observations in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local dashboard database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

  it('keeps true departures separate from admissions and only recognizes real age-window snapshots', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Dashboard reach QA' },
    });
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Fixture' },
      });
      const date = new Date('2026-10-01T00:00:00.000Z');
      const range = { from: date, to: new Date('2026-10-01T23:59:59.999Z') };
      await db.telegramChannelAudienceSnapshot.createMany({
        data: [
          {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            collectedAt: new Date('2026-09-30T00:00:00Z'),
            subscribersCount: 1000,
            postsWindow: 0,
          },
          {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            collectedAt: new Date('2026-09-01T00:00:00Z'),
            subscribersCount: 500,
            postsWindow: 0,
          },
        ],
      });
      await db.telegramChannelStatsPoint.createMany({
        data: ['Joined', 'Left'].map((seriesLabel, index) => ({
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          date,
          metric: 'followers_graph',
          series: 'y' + index,
          seriesLabel,
          graphType: 'line',
          value: index === 0 ? 900 : 24,
        })),
      });
      const post = await db.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: '111',
          postDate: date,
          viewsCount: 3000,
        },
      });
      await db.telegramPostMetricSnapshot.createMany({
        data: [
          {
            telegramPostId: post.id,
            collectedAt: new Date('2026-10-02T01:00:00.000Z'),
            viewsCount: 200,
          },
          {
            telegramPostId: post.id,
            collectedAt: new Date('2026-10-03T01:00:00.000Z'),
            viewsCount: 313,
          },
          {
            telegramPostId: post.id,
            collectedAt: new Date('2026-10-05T00:00:00.000Z'),
            viewsCount: 1000,
          },
        ],
      });
      const now = new Date('2026-10-06T00:00:00.000Z');
      const estimate = await readChannelEstimates(
        db as PrismaService,
        workspace.id,
        [channel.id],
        range,
        range,
        now,
      );
      expect(estimate.get(channel.id)).toMatchObject({
        startSubscribers: 1000,
        left: 24,
      });
      const distant = {
        from: new Date('2026-10-10T00:00:00Z'),
        to: new Date('2026-10-10T23:59:59Z'),
      };
      expect(
        (
          await readChannelEstimates(
            db as PrismaService,
            workspace.id,
            [channel.id],
            distant,
            distant,
            now,
          )
        ).get(channel.id)?.startSubscribers,
      ).toBeNull();
      await expect(
        readAudienceMovement(
          db as PrismaService,
          workspace.id,
          [channel.id],
          range,
          now,
        ),
      ).resolves.toEqual([{ channelId: channel.id, joined: 900, left: 24 }]);
      const reach = await readReachObservations(
        db as PrismaService,
        workspace.id,
        [channel.id],
        range,
        now,
      );
      expect(reach.sort((a, b) => a.hours - b.hours)).toEqual([
        { channelId: channel.id, hours: 24, sum: 200, count: 1 },
        { channelId: channel.id, hours: 48, sum: 313, count: 1 },
      ]);
      await expect(
        readAudienceMovement(
          db as PrismaService,
          workspace.id,
          [channel.id],
          { from: date, to: new Date('2026-10-02T23:59:59.999Z') },
          now,
        ),
      ).resolves.toEqual([{ channelId: channel.id, joined: null, left: null }]);
      await expect(
        readReachObservations(
          db as PrismaService,
          'other-workspace',
          [channel.id],
          range,
          now,
        ),
      ).resolves.toEqual([]);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
    }
  });
});
