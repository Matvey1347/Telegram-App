import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

const DAY = 86_400_000;
const now = new Date('2027-01-02T09:30:00Z');
const times = ['01:10', '09:10', '12:10', '20:10'];
type Range = { gte: Date; lt: Date };
type Post = {
  id: string;
  scheduledAt: Date;
  revisions: [];
  telegramChannelId: string;
};

describe('AI Posting Autopilot with a horizon of up to a year', () => {
  beforeEach(() => jest.useFakeTimers({ now }));
  afterEach(() => jest.useRealTimers());

  /** One channel with the real schedule service; scheduled posts stay for the next run. */
  const channel = (
    configuration: Record<string, unknown>,
    posts: Post[] = [],
    timezone = 'Europe/Kyiv',
  ) => {
    const queries: { kind: string; days: number }[] = [];
    let stock = 0;
    const inRange = (range: Range) =>
      posts.filter(
        ({ scheduledAt }) => scheduledAt >= range.gte && scheduledAt < range.lt,
      );
    const days = (range: Range) => (+range.lt - +range.gte) / DAY;
    let summary: unknown = null;
    const prisma = {
      telegramAiPostingSettings: {
        findFirst: jest.fn(async () => ({
          id: 'settings',
          mode: 'AUTOPILOT',
          draftExpirationDays: 60,
          autopilotLastSummary: summary,
          configuration: {
            autopilotScheduleViaBot: true,
            autopilotStockOnly: true,
            ...configuration,
          },
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'owner' }),
      },
      workspace: { findUnique: jest.fn().mockResolvedValue({ timezone }) },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ title: 'Editorial' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'channel' }]),
      },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn().mockResolvedValue({
          selectionMode: 'FULL',
          selectedSlots: [],
          schedule: { slots: times.map((time) => ({ id: time, time })) },
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            channelId: 'channel',
            selectionMode: 'FULL',
            selectedSlots: [],
            schedule: {
              slots: times.map((time) => ({
                id: time,
                time,
                title: time,
                kind: 'CONTENT',
                isActive: true,
              })),
            },
          },
        ]),
      },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValue(600),
        findMany: jest.fn(async ({ where, select }) => {
          if (select.revisions) {
            const range = where.AND[0].OR[0].scheduledAt as Range;
            queries.push({ kind: 'daily limit', days: days(range) });
            return inRange(range);
          }
          if (select.publicationSlotId) {
            const range = where.OR[0].scheduledAt as Range;
            queries.push({ kind: 'schedule', days: days(range) });
            return inRange(range);
          }
          if (where.status?.in) {
            // Days whose posts are really read: every range of the OR, without overlaps.
            const read = new Set<number>();
            for (const { scheduledAt } of where.OR as { scheduledAt: Range }[])
              for (let at = +scheduledAt.gte; at < +scheduledAt.lt; at += DAY)
                read.add(at);
            queries.push({ kind: 'votes', days: read.size });
            return [];
          }
          return Array.from({ length: 60 }, () => ({
            id: `draft-${stock++}`,
            text: 'Text',
          }));
        }),
      },
      telegramAiPostingAutopilotRun: { update: jest.fn() },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const add = (at: Date) =>
      posts.push({
        id: String(posts.length),
        scheduledAt: at,
        revisions: [],
        telegramChannelId: 'channel',
      });
    const publication = {
      scheduleManagedPostForUser: jest.fn(
        async (_user, _channel, _draft, dto: { scheduledAt: string }) => {
          add(new Date(dto.scheduledAt));
          return { scheduleMode: 'LOCAL' };
        },
      ),
    };
    const schedule = new TelegramPublicationSchedulesService(
      prisma as never,
      { resolveWorkspaceIdForUser: async () => 'workspace' } as never,
      {} as never,
    );
    const service = new TelegramAiPostingAutopilotChannelService(
      prisma as never,
      {} as never,
      {} as never,
      schedule,
      publication as never,
      { require: jest.fn() } as never,
    );
    const run = async () => {
      queries.length = 0;
      const result = await service.run('workspace', 'channel', 'run', 'worker');
      summary = result;
      return result;
    };
    return { run, posts, add, queries };
  };
  const perDay = (posts: Post[], timezone = 'Europe/Kyiv') => {
    const counts = new Map<string, number>();
    for (const { scheduledAt } of posts) {
      const day = scheduledAt.toLocaleDateString('sv-SE', {
        timeZone: timezone,
      });
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    return counts;
  };

  it.each(['Europe/Kyiv', 'America/New_York'])(
    'fills 365 days run by run, never above the daily plan (%s)',
    async (timezone) => {
      const { run, posts } = channel(
        { autopilotCoverageDays: 365 },
        [],
        timezone,
      );
      let result = await run();
      expect(result).toMatchObject({
        scheduled: 40,
        targetCoverageDays: 365,
        refillThrough: '2028-01-02T09:30:00.000Z',
      });
      for (let runs = 1; result.refillThrough && runs < 60; runs++)
        result = await run();

      expect(result).toMatchObject({
        refillThrough: null,
        coverageDays: 365,
        errors: [],
      });
      const counts = perDay(posts, timezone);
      // No day is skipped at a border between two reads of the schedule.
      const planned = [...counts.entries()].sort();
      expect(
        (Date.parse(planned.at(-1)![0]) - Date.parse(planned[0][0])) / DAY + 1,
      ).toBe(counts.size);
      expect(counts.size).toBeGreaterThanOrEqual(365);
      const full = planned.slice(1, -1).map(([, count]) => count);
      expect(new Set(full)).toEqual(new Set([times.length]));
      expect(new Set(posts.map(({ scheduledAt }) => +scheduledAt)).size).toBe(
        posts.length,
      );
    },
  );

  /** Every slot of the next `days` days already holds a post. */
  const filled = (days: number) => {
    const posts: Post[] = [];
    for (let day = 0; day <= days; day++)
      for (const time of ['23:10', '07:10', '10:10', '18:10']) {
        const date = new Date(Date.parse('2027-01-01T00:00:00Z') + day * DAY)
          .toISOString()
          .slice(0, 10);
        posts.push({
          id: `${date}-${time}`,
          scheduledAt: new Date(`${date}T${time}:00Z`),
          revisions: [],
          telegramChannelId: 'channel',
        });
      }
    return posts;
  };

  it('starts on the new days at once when the horizon of a covered channel is widened', async () => {
    const ordinary = channel({ autopilotCoverageDays: 30 }, filled(25));
    expect((await ordinary.run()).scheduled).toBe(0);

    const widened = channel({ autopilotCoverageDays: 365 }, filled(31));
    const before = widened.posts.length;
    expect((await widened.run()).scheduled).toBe(40);
    expect(
      Math.min(
        ...widened.posts.slice(before).map(({ scheduledAt }) => +scheduledAt),
      ),
    ).toBeGreaterThan(+now + 28 * DAY);
  });

  it('does not refill one freed slot of a stock already planned', async () => {
    const posts = filled(366);
    posts.splice(400, 1);
    expect(
      (await channel({ autopilotCoverageDays: 365 }, posts).run()).scheduled,
    ).toBe(0);
  });

  it('reads a year in allowed windows once and only the days being filled after that', async () => {
    const { run, queries } = channel(
      { autopilotCoverageDays: 400, slotLengthOrder: [['short']] },
      filled(300),
    );
    expect((await run()).scheduled).toBe(40);
    const of = (kind: string) =>
      queries.filter((query) => query.kind === kind).map((query) => query.days);
    expect(Math.max(...of('schedule'))).toBeLessThanOrEqual(62);
    expect(of('schedule').length).toBeLessThanOrEqual(8);
    expect(Math.max(...of('votes'))).toBeLessThan(15);
    expect(queries.length).toBeLessThanOrEqual(12);
  });

  it('does not read the votes of the months between a freed slot and the open tail', async () => {
    const posts = filled(330);
    posts.splice(20, 1);
    const { run, queries } = channel({ autopilotCoverageDays: 400 }, posts);
    expect((await run()).scheduled).toBe(40);
    expect(queries.find(({ kind }) => kind === 'votes')!.days).toBeLessThan(20);
  });
});
