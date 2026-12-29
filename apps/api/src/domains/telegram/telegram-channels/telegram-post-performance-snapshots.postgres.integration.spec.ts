import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  comparablePostViews,
  scoreTelegramPostPerformance,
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
    const db = testPrismaClient({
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
      const regular = posts.flatMap((post, index) => {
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
      // Second snapshots at the same instant with other values, null included:
      // at the 24 h target of every post and at its latest snapshot.
      const history = regular
        .concat(
          posts.flatMap((post, index) => {
            const due = regular.filter(
              (row) => row.telegramPostId === post.id && row.collectedAt <= now,
            );
            const at24h = due.find(
              ({ collectedAt }) =>
                collectedAt.getTime() === post.postDate.getTime() + 24 * HOUR,
            );
            return [at24h, due.at(-1)].flatMap((row) =>
              row
                ? [{ ...row, viewsCount: index % 3 ? 9_000 + index : null }]
                : [],
            );
          }),
        )
        .map((row, index) => ({
          ...row,
          // Alternate which of two equal instants has the lower id.
          id: `${index % 2 ? 'a' : 'b'}-${index}-${workspace.id}`,
        }));
      await db.telegramPostMetricSnapshot.createMany({ data: history });

      const loaded = await loadPerformanceSnapshots(
        db as unknown as PrismaService,
        posts.map(({ id }) => id),
        now,
      );

      const wholeHistory = await db.telegramPostMetricSnapshot.findMany({
        where: { telegramPost: { telegramChannelId: channel.id } },
        orderBy: [{ collectedAt: 'asc' }, { id: 'asc' }],
      });
      const score = (snapshotsOf: (id: string) => unknown[]) => {
        const inputs = posts.map((post) => ({
          ...post,
          metricSnapshots: snapshotsOf(post.id),
          adSalePlacements: [],
          managedPosts: [],
        })) as unknown as PerformancePostInput[];
        const views = inputs.flatMap(
          (post) => comparablePostViews(post, now) ?? [],
        );
        return inputs.map((post) =>
          scoreTelegramPostPerformance(post, views, 'Europe/Warsaw', now),
        );
      };
      const actual = score((id) => loaded.get(id) ?? []);
      expect(actual).toEqual(
        score((id) => wholeHistory.filter((row) => row.telegramPostId === id)),
      );
      expect(actual.some(({ score24h }) => score24h != null)).toBe(true);
      expect(actual.some(({ scoreFinal }) => scoreFinal != null)).toBe(true);
      // Four targets, two picks each, and the final one.
      expect(
        Math.max(...[...loaded.values()].map((rows) => rows.length)),
      ).toBeLessThanOrEqual(9);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  }, 60_000); // Seeds tens of thousands of rows: far over Jest's 5 s default on CI.
});
