import type {
  DashboardIntakeChannel,
  DashboardIntakeTest,
  DashboardIntakeWindow,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * Test 2 (docs/dashboard/INTAKE_TEST.md): a channel's test starts the moment
 * its first admission is recorded and counts every admission since `since`
 * (the sample is only the target and the completeness threshold); the whole
 * test starts when every channel has begun. Only admissions after `since` count. Windows are counted
 * from the channel's own moment.
 */
export const INTAKE_SAMPLE = 100;
const HOUR = 3_600_000;
/** Confirmed start of the new admission (UTC); earlier admissions are history, not part of the test. */
export const DEFAULT_INTAKE_SINCE = new Date('2026-12-26T16:29:00.000Z');
export const INTAKE_WINDOWS = {
  day1: 24 * HOUR,
  day2: 48 * HOUR,
  day3: 72 * HOUR,
  week: 7 * 24 * HOUR,
} as const;

/** Default test channels; each entry lists spellings of one channel name. */
export const DEFAULT_INTAKE_CHANNELS: string[][] = [
  ['Прийом дня', 'Приём дня', 'Прием дня', 'Priyom dnya'],
  ['Жіноча сила', 'Женская сила', 'Zhinocha syla'],
  ['Фрейдзона', 'Фрейд зона', 'Freudzone', 'Freid zone'],
];

export const normalizeTitle = (value: string) =>
  value
    .toLowerCase()
    .replace(/[ёе]/g, 'е')
    .replace(/[іїи]/g, 'и')
    .replace(/є/g, 'е')
    .replace(/ґ/g, 'г')
    .replace(/[^\p{L}\p{N}]+/gu, '');

type Channel = {
  id: string;
  title: string;
  photoUrl?: string | null;
};

/** Picks, per name group, the channel whose title contains a spelling (shortest title wins). */
export function matchIntakeChannels(channels: Channel[], groups: string[][]) {
  const matched: Channel[] = [];
  const missing: string[] = [];
  for (const group of groups) {
    const spellings = group.map(normalizeTitle).filter(Boolean);
    const found = channels
      .filter(
        (c) =>
          !matched.includes(c) &&
          spellings.some((s) => normalizeTitle(c.title).includes(s)),
      )
      .sort((a, b) => a.title.length - b.title.length)[0];
    if (found) matched.push(found);
    else missing.push(group[0]);
  }
  return { matched, missing };
}

async function windowFor(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  cohort: Array<{ joinedAt: Date; leftAt: Date | null }>,
  reachedAt: Date,
  length: number,
  now: Date,
): Promise<DashboardIntakeWindow> {
  const end = new Date(+reachedAt + length);
  const until = end < now ? end : now;
  const posts = await prisma.telegramPost.aggregate({
    where: {
      workspaceId,
      telegramChannelId: channelId,
      excludeFromAnalytics: false,
      postDate: { gte: reachedAt, lte: until },
    },
    _count: { _all: true },
    _sum: { viewsCount: true, reactionsCount: true },
  });
  // Leaves among everyone who joined through the channel's recorded links, not only the cohort.
  const totalLeft = await prisma.telegramInviteLinkMember.count({
    where: {
      workspaceId,
      telegramChannelId: channelId,
      leftAt: { gte: reachedAt, lte: until },
      OR: [
        { inviteLinkId: { not: null } },
        { joinSource: { in: ['request', 'link'] } },
      ],
    },
  });
  // Only members already admitted by the window end belong to the window.
  const seen = cohort.filter((m) => m.joinedAt <= until);
  const left = seen.filter((m) => m.leftAt && m.leftAt <= until).length;
  return {
    complete: end <= now,
    posts: posts._count._all,
    views: posts._sum.viewsCount,
    reactions: posts._sum.reactionsCount,
    left,
    accepted: seen.length,
    remaining: seen.length - left,
    totalLeft,
  };
}

export async function readIntakeTest(
  prisma: PrismaService,
  workspaceId: string,
  channels: Channel[],
  groups: string[][],
  now: Date,
  since?: Date,
): Promise<DashboardIntakeTest> {
  since ??= DEFAULT_INTAKE_SINCE;
  const { matched, missing } = matchIntakeChannels(channels, groups);
  // Requests are admitted through invite links; only a link known to need no
  // approval (createsJoinRequest = false) is a plain join. NULL (unknown)
  // counts as an admission, like in mutual-promotion attribution.
  const memberWhere = (telegramChannelId: string) => ({
    workspaceId,
    telegramChannelId,
    joinedAt: { gte: since },
    OR: [
      { inviteLinkId: null, joinSource: { in: ['request', 'link'] } },
      { inviteLink: { OR: [{ createsJoinRequest: true }, { createsJoinRequest: null }] } },
    ],
  });
  const rows: DashboardIntakeChannel[] = [];
  for (const channel of matched) {
    const [admitted, cohort] = await Promise.all([
      prisma.telegramInviteLinkMember.count({ where: memberWhere(channel.id) }),
      prisma.telegramInviteLinkMember.findMany({
        where: memberWhere(channel.id),
        orderBy: [{ joinedAt: 'asc' }, { joinEventId: 'asc' }],
        select: { joinedAt: true, leftAt: true },
      }),
    ]);
    const first = cohort[0]?.joinedAt ?? null;
    const reached =
      cohort.length >= INTAKE_SAMPLE
        ? cohort[INTAKE_SAMPLE - 1].joinedAt
        : null;
    const [day1, day2, day3, week] = first
      ? await Promise.all(
          Object.values(INTAKE_WINDOWS).map((length) =>
            windowFor(
              prisma,
              workspaceId,
              channel.id,
              cohort,
              first,
              length,
              now,
            ),
          ),
        )
      : [null, null, null, null];
    rows.push({
      id: channel.id,
      title: channel.title,
      avatarPresentation: channel.photoUrl
        ? {
            type: 'image',
            id: channel.id,
            url: channel.photoUrl,
            name: channel.title,
          }
        : null,
      admitted,
      reachedAt: reached?.toISOString() ?? null,
      firstAt: first?.toISOString() ?? null,
      // Far below the sample means the membership journal is not fully read yet.
      dataComplete: admitted * 2 >= INTAKE_SAMPLE,
      day1,
      day2,
      day3,
      week,
    });
  }
  const times = rows.map((r) => r.firstAt);
  const startedAt =
    rows.length === groups.length && times.every(Boolean)
      ? (times as string[]).reduce((a, b) => (a > b ? a : b))
      : null;
  return {
    sample: INTAKE_SAMPLE,
    since: since.toISOString(),
    startedAt,
    channels: rows,
    missing,
  };
}
