import type { PrismaService } from '../../../prisma/prisma.service';
import { readVpPeriodViews } from './dashboard-vp-period-views';

/**
 * Views of the VP posts that advertised each channel in the period, per
 * channel. It is the same computation as the test's period total (old folders
 * plus direct mutual plans, boundary snapshots, partial sums), so a channel's
 * number is made of the same posts as the total. A channel without any
 * measurable post stays out of the map (null, not zero).
 */
export async function readVpViews(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
): Promise<Map<string, number>> {
  const views = new Map<string, number>();
  const now = new Date();
  for (const id of channelIds) {
    const report = await readVpPeriodViews(
      prisma,
      workspaceId,
      [id],
      from,
      to,
      now,
    );
    if (report.views != null) views.set(id, report.views);
  }
  return views;
}
