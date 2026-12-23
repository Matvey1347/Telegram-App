import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  computeTelegramPostPerformance,
  type PerformancePostInput,
} from './telegram-post-performance-math';
import { loadPerformanceSnapshots } from './telegram-post-performance-snapshots';

const HOUR = 3_600_000;
const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;

(url ? describe : describe.skip)('performance snapshots from Postgres', () => {
  it('gives the same scores as the whole history while loading a small part of it', async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const now = new Date('2026-12-23T01:00:07.514Z');
    const workspace = await db.workspace.create({
      data: { name: `performance-${randomUUID()}` },
    });
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Performance test' },
      });
      // Ages from one hour to 40 days, so every target is both due and not due.
      const posts = await db.telegramPost.createManyAndReturn({
        data: Array.from({ length: 120 }, (_, index) => ({
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: String(index),
          postDate: new Date(now.getTime() - (1 + index * 8) * HOUR),
          viewsCount: 5_000 + index,
        })),
      });
      const history = posts.flatMap((post, index) => {
        // Uneven steps and gaps: some posts miss a window or sit on its edge.
        const step = [1, 2, 3, 7, 13][index % 5];
        return Array.from({ length: Math.ceil(900 / step) }, (_, k) => ({
          telegramPostId: post.id,
          collectedAt: new Date(post.postDate.getTime() + k * step * HOUR),
          viewsCount: k % 6 === 5 ? null : 100 + index + k,
          reactionsCount: k % 9,
          forwardsCount: k % 4,
          commentsCount: null,
        })).filter(
          ({ collectedAt }) =>
            collectedAt.getTime() <= now.getTime() + 30 * HOUR,
        );
      });
      await db.telegramPostMetricSnapshot.createMany({ data: history });

      const loaded = await loadPerformanceSnapshots(
        db as unknown as PrismaService,
        posts.map(({ id }) => id),
        now,
      );

      const score = (snapshotsOf: (id: string) => unknown[]) => {
        const inputs = posts.map((post) => ({
          ...post,
          metricSnapshots: snapshotsOf(post.id),
          adSalePlacements: [],
          managedPosts: [],
        })) as unknown as PerformancePostInput[];
        return inputs.map((post) =>
          computeTelegramPostPerformance(post, inputs, 'Europe/Warsaw', now),
        );
      };
      const actual = score((id) => loaded.get(id) ?? []);
      expect(actual).toEqual(
        score((id) => history.filter((row) => row.telegramPostId === id)),
      );
      expect(actual.some(({ score24h }) => score24h != null)).toBe(true);
      expect(actual.some(({ scoreFinal }) => scoreFinal != null)).toBe(true);
      expect([...loaded.values()].flat().length).toBeLessThan(
        history.length / 4,
      );
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  });
});
