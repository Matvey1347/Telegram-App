import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  buildChannelSourceHealth,
  channelSourceEvidenceSelect,
} from './channel-source-health';

const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;
(url ? describe : describe.skip)('historical channel source evidence', () => {
  it('ignores a newer unavailable snapshot and does not invent a successful status', async () => {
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
      data: { name: `source-health-${randomUUID()}` },
    });
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Source health test' },
      });
      await db.telegramChannelStatsSnapshot.createMany({
        data: [
          {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            snapshotDate: new Date('2026-10-01'),
            syncedAt: new Date('2026-10-01'),
            rawStats: {},
            normalizedStats: { status: 'available' },
          },
          {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            snapshotDate: new Date('2026-10-02'),
            syncedAt: new Date('2026-10-02'),
            rawStats: {},
            normalizedStats: { status: 'unavailable' },
          },
        ],
      });
      const row = await db.telegramChannel.findUniqueOrThrow({
        where: { id: channel.id },
        select: {
          autoSyncEnabled: true,
          syncIncludeChannelStats: true,
          ...channelSourceEvidenceSelect(workspace.id),
        },
      });
      expect(
        buildChannelSourceHealth(row, new Date('2026-12-01'))
          .syncIncludeChannelStats,
      ).toMatchObject({
        status: 'unknown',
        lastSuccessAt: '2026-10-01T00:00:00.000Z',
        isStale: true,
      });
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  });
});
