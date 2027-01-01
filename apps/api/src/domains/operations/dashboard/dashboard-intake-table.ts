import { Prisma } from '@prisma/client';
import type {
  DashboardIntakeTable,
  DashboardIntakeTableRow,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { DEFAULT_INTAKE_SINCE } from './dashboard-intake-test';

type Channel = { id: string; title: string; photoUrl: string | null };
type Counts = { channelId: string; hours: number; end: Date } & Record<
  'joined' | 'left',
  number
> & { firstAt: Date };

const utc = (date: Date) =>
  Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * Who joined, left and stayed 24, 48 and 72 hours after the channel's first
 * admission since `since`. The same cohort as the admission test
 * (`readIntakeTest`): joins by request or link, without the links known to need
 * no approval. One aggregate for all channels.
 */
export async function readIntakeTable(
  prisma: Pick<PrismaService, '$queryRaw'>,
  workspaceId: string,
  channels: Channel[],
  now: Date,
  since = DEFAULT_INTAKE_SINCE,
): Promise<DashboardIntakeTable> {
  const counts = channels.length
    ? await prisma.$queryRaw<Counts[]>`
        WITH cohort AS (
          SELECT member."telegramChannelId" AS channel,
            member."joinedAt" AS joined, member."leftAt" AS gone
          FROM "TelegramInviteLinkMember" AS member
          LEFT JOIN "TelegramInviteLink" AS link ON link."id" = member."inviteLinkId"
          WHERE member."workspaceId" = ${workspaceId}
            AND member."telegramChannelId" IN (${Prisma.join(channels.map(({ id }) => id))})
            AND member."joinedAt" >= ${utc(since)}
            AND member."joinedAt" <= ${utc(now)}
            AND CASE WHEN member."inviteLinkId" IS NULL
              THEN member."joinSource" IN ('request', 'link')
              ELSE link."createsJoinRequest" IS DISTINCT FROM FALSE END
        ), started AS (
          SELECT channel, MIN(joined) AS first FROM cohort GROUP BY channel
        ), spans AS (
          SELECT channel, first, hours, first + make_interval(hours => hours) AS finish
          FROM started CROSS JOIN (VALUES (24), (48), (72)) AS span(hours)
        )
        SELECT spans.channel AS "channelId", spans.hours, spans.first AS "firstAt",
          spans.finish AS "end", COUNT(*)::int AS "joined",
          (COUNT(*) FILTER (WHERE cohort.gone <= LEAST(spans.finish, ${utc(now)})))::int AS "left"
        FROM spans JOIN cohort ON cohort.channel = spans.channel AND cohort.joined <= spans.finish
        GROUP BY spans.channel, spans.hours, spans.first, spans.finish`
    : [];
  const window = (channelId: string, hours: number) => {
    const row = counts.find(
      (item) => item.channelId === channelId && item.hours === hours,
    )!;
    const { joined, left } = row;
    return { complete: row.end <= now, joined, left, remaining: joined - left };
  };
  const rows = channels.map(({ id, title, photoUrl }) => {
    const first = counts.find((item) => item.channelId === id)?.firstAt;
    return {
      id,
      title,
      photoUrl,
      firstAt: first?.toISOString() ?? null,
      windows: first
        ? { 24: window(id, 24), 48: window(id, 48), 72: window(id, 72) }
        : null,
    } satisfies DashboardIntakeTableRow;
  });
  const joined = (row: DashboardIntakeTableRow) => row.windows?.['72'].joined;
  // Channels with data first; the rest keep the order of names.
  rows.sort(
    (a, b) =>
      (joined(b) ?? -1) - (joined(a) ?? -1) || a.title.localeCompare(b.title),
  );
  return { since: since.toISOString(), rows };
}
