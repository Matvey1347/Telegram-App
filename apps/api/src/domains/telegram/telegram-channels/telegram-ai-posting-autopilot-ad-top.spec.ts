import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

/** 22.12 14:42 in Kyiv: an ad was sold for 25.12 12:00 outside the plan two minutes earlier. */
const now = new Date('2026-12-22T12:42:34Z');
const adAt = new Date('2026-12-25T10:00:00Z');
const plan = ['09:10', '12:10', '13:10', '16:10'];

describe('AI Posting Autopilot next to a sold ad', () => {
  beforeEach(() => jest.useFakeTimers({ now }));
  afterEach(() => jest.useRealTimers());

  /** What the autopilot schedules on 25.12 in a workspace of the given timezone. */
  const run = async (tops: { at: Date; until: Date }[][], timezone = 'Europe/Kyiv',
    posts: { scheduledAt: Date; revisions: { scheduledAt: Date }[] }[] = [],
    times = plan,
  ) => {
    let read = 0;
    const prisma = {
      telegramAiPostingSettings: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60,
          configuration: { autopilotScheduleViaBot: true, autopilotStockOnly: true },
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workspaceMember: { findFirst: jest.fn().mockResolvedValue({ userId: 'owner' }) },
      workspace: { findUnique: jest.fn().mockResolvedValue({ timezone }) },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ title: 'Editorial' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'channel' }]),
      },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn().mockResolvedValue({
          selectionMode: 'FULL', selectedSlots: [],
          schedule: { slots: times.map((time) => ({ id: time, time })) },
        }),
        findMany: jest.fn().mockResolvedValue([{
          channelId: 'channel', selectionMode: 'FULL', selectedSlots: [],
          schedule: { slots: times.map((time) => ({ id: time, time, title: time, kind: 'CONTENT', isActive: true })) },
        }]),
      },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValue(100),
        findMany: jest.fn().mockImplementation(async ({ where }) => where.status?.in
          ? posts.map((post, i) => ({ ...post, id: String(i), telegramChannelId: 'channel' })) : Array.from({ length: 100 }, (_, i) => ({ id: `draft-${i}`, text: 'Text' }))),
      },
      telegramAiPostingAutopilotRun: { update: jest.fn() },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      $queryRaw: jest.fn().mockImplementation(async (...query) =>
        JSON.stringify(query).includes('topDurationMinutesSnapshot')
          ? tops[Math.min(read++, tops.length - 1)] : []),
    };
    const publication = { get scheduleManagedPostForUser() { return this.scheduleManagedPost; }, scheduleManagedPost: jest.fn().mockResolvedValue({ scheduleMode: 'LOCAL' }) };
    const schedule = new TelegramPublicationSchedulesService(
      prisma as never, { resolveWorkspaceIdForUser: async () => 'workspace' } as never, {} as never,
    );
    const service = new TelegramAiPostingAutopilotChannelService(
      prisma as never, {} as never, {} as never, schedule, publication as never, { require: jest.fn() } as never,
    );
    const summary = await service.run('workspace', 'channel', 'run', 'worker');
    const slots = publication.scheduleManagedPost.mock.calls
      .map(([, , , dto]) => dto as { scheduledAt: string; publicationSlotId: string });
    return {
      summary,
      times: slots.map(({ scheduledAt }) => scheduledAt).sort(),
      day: slots.filter(({ scheduledAt }) => scheduledAt.startsWith('2026-12-25')).map((slot) => slot.publicationSlotId),
      others: slots.filter(({ scheduledAt }) => scheduledAt.startsWith('2026-12-24')).map((slot) => slot.publicationSlotId),
    };
  };
  const top = (minutes: number) => [{ at: adAt, until: new Date(+adAt + minutes * 60_000) }];

  const ordinary = (time: string, previous?: string) => {
    const at = (hhmm: string) => new Date(`2026-12-25T${hhmm}:00+02:00`);
    return { scheduledAt: at(time), revisions: previous ? [{ scheduledAt: at(previous) }] : [] };
  };
  const regular = ['09:10', '12:10', '17:10', '20:10'];

  it('does not add a fifth post after a move off the grid, even without an ad or revision', async () => {
    const posts = ['09:10', '13:10', '17:10', '20:10'].map((time) => ordinary(time));
    const { day, others } = await run([[]], 'Europe/Kyiv', posts, regular);
    expect(day).toEqual([]);
    expect(others).toEqual(regular);
  });

  it('keeps the vacated time free and fills a different gap on the same day', async () => {
    const posts = [ordinary('09:10'), ordinary('13:10', '12:10'), ordinary('20:10')];
    expect((await run([[]], 'Europe/Kyiv', posts, regular)).day).toEqual(['17:10']);
  });

  it('leaves the 12:10 slot empty while an ad sold for 12:00 is on top', async () => {
    const { day, others, summary } = await run([top(60)]);
    expect(day).toEqual(['09:10', '13:10', '16:10']);
    expect(others).toEqual(plan);
    // The held slot is not a hole the autopilot keeps trying to fill.
    expect(summary.errors).toEqual([]);
    expect(summary.coverageDays).toBeGreaterThan(7);
  });

  it('takes the sold hours from the placement', async () => {
    expect((await run([top(120)])).day).toEqual(['09:10', '16:10']);
  });

  it('gives away a slot exactly at the end of the time on top', async () => {
    expect((await run([top(10)])).day).toEqual(plan);
  });

  it('compares instants, not clock times', async () => {
    // In Warsaw the 12:10 slot is 11:10 UTC, after the ad's hour.
    expect((await run([top(60)], 'Europe/Warsaw')).day).toEqual(plan);
  });

  it('fills the days after the refill window when ads hold every free slot in it', async () => {
    const until = new Date(+now + 10 * 86_400_000);
    const { times, summary } = await run([[{ at: now, until }]]);
    expect(times.length).toBeGreaterThan(30);
    expect(times.every((at) => Date.parse(at) >= +until)).toBe(true);
    expect(summary.errors).toEqual([]);
  });

  it('sees an ad sold while the run was already working', async () => {
    expect((await run([[], top(60)])).day).toEqual(['09:10', '13:10', '16:10']);
  });
});
