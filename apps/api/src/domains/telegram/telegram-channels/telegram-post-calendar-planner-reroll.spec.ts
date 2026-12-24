import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';

type Post = {
  id: string;
  title: string;
  status: string;
  scheduledAt: Date | null;
  plannerRunId?: string | null;
  scheduleMode?: string | null;
  botOnlySchedule?: boolean;
  adSale?: boolean;
};
type Where = {
  status?: string | { in: string[] };
  id?: { in?: string[]; notIn?: string[] };
  scheduledAt?: { in?: Date[]; gte?: Date; lt?: Date };
  AND?: Where[];
  OR?: Where[];
  adSalePlacements?: object;
};

const morning = new Date('2099-08-10T07:30:00Z');
const noon = new Date('2099-08-10T09:00:00Z');
const slot = (id: string, time: string) => ({
  id, time, weekday: 1, timezone: 'Europe/Warsaw', position: 0, isActive: true, formatId: null, postGroupIds: [],
});

/** The parts of a Prisma filter the reroll relies on; the fake keeps real state between calls. */
const matches = (post: Post, where: Where): boolean => {
  const at = post.scheduledAt ? +post.scheduledAt : NaN;
  const { status, id, scheduledAt: time } = where;
  return (
    (!status || (typeof status === 'string' ? post.status === status : status.in.includes(post.status))) &&
    (!id?.in || id.in.includes(post.id)) && !id?.notIn?.includes(post.id) &&
    (!time?.in || time.in.some((date) => +date === at)) &&
    (!time?.gte || at >= +time.gte) && (!time?.lt || at < +time.lt) &&
    !(where.adSalePlacements && post.adSale) &&
    (where.AND ?? []).every((part) => matches(post, part)) &&
    // The eligibility OR filters on fields the fake does not have.
    (!where.OR || where.OR.some((part) => 'aiPostingGeneration' in part || matches(post, part)))
  );
};

describe('Rerolling a planned day', () => {
  const setup = (over: { posts?: Post[]; slots?: object[] } = {}) => {
    const planned = (id: string, scheduledAt: Date): Post =>
      ({ id, title: id, status: 'SCHEDULED', scheduledAt, plannerRunId: 'old' });
    const posts: Post[] = over.posts ?? [
      planned('first', morning),
      planned('second', noon),
      { id: 'draft', title: 'draft', status: 'DRAFT', scheduledAt: null },
    ];
    const byId = (id: string) => posts.find((post) => post.id === id)!;
    const place = (id: string, at: string) =>
      Object.assign(byId(id), { status: 'SCHEDULED', scheduledAt: new Date(at) });
    const prisma = {
      telegramChannel: { findFirst: () => Promise.resolve({ id: 'channel' }) },
      workspace: { findUnique: () => Promise.resolve({ timezone: 'Europe/Warsaw' }) },
      telegramPostPlannerSlot: {
        findMany: () => Promise.resolve(over.slots ?? [slot('slot-1', '09:30'), slot('slot-2', '11:00')]),
      },
      telegramAiPostingSettings: { findFirst: () => Promise.resolve(null) },
      telegramManagedPost: {
        findMany: ({ where }: { where: Where }) =>
          Promise.resolve(posts.filter((post) => matches(post, where)).map((post) => ({ ...post }))),
        updateMany: () => Promise.resolve({ count: 1 }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: (run: (tx: unknown) => unknown) => run(prisma),
    };
    const publication = {
      returnManagedPostToDraft: jest.fn((_user: string, _channel: string, id: string) =>
        Promise.resolve(Object.assign(byId(id), { status: 'DRAFT', scheduledAt: null }))),
      scheduleManagedPost: jest.fn((...[, , id, dto]: [string, string, string, { scheduledAt: string }, undefined, boolean]) =>
        Promise.resolve(place(id, dto.scheduledAt))),
    };
    const bulk = {
      scheduleManagedPostsBatch: jest.fn((_user: string, _channel: string, dto: { items: { postId: string; scheduledAt: string }[] }) => {
        for (const item of dto.items) place(item.postId, item.scheduledAt);
        return Promise.resolve({ results: dto.items.map(({ postId }) => ({ postId, success: true })) });
      }),
    };
    const service = new TelegramPostCalendarPlannerService(
      prisma as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('workspace') } as never,
      bulk as never,
      publication as never,
    );
    return {
      prisma, publication, bulk, place, byId,
      reroll: () => service.rerollDay('user', 'channel', { date: '2099-08-10' }),
      day: () => Object.fromEntries(posts.filter((post) => post.status === 'SCHEDULED')
        .map((post) => [post.scheduledAt!.toISOString().slice(11, 16), post.id])),
    };
  };
  const before = { '07:30': 'first', '09:00': 'second' };
  const ad = (from: string, to: string) =>
    [{ at: new Date(`2099-08-10T${from}Z`), until: new Date(`2099-08-10T${to}Z`) }];

  it('puts other posts of the pool into the same times', async () => {
    const { reroll, day } = setup();
    await reroll();
    expect(day()).toEqual({ '07:30': 'second', '09:00': 'draft' });
  });

  it('leaves the day as it is when sold ads cover every slot', async () => {
    const { reroll, day, prisma, publication } = setup();
    prisma.$queryRaw.mockResolvedValue(ad('07:00', '10:00'));
    await expect(reroll()).rejects.toThrow('Planner produced no assignments');
    expect(day()).toEqual(before);
    expect(publication.returnManagedPostToDraft).not.toHaveBeenCalled();
  });

  it.each([0, 1])('leaves the day as it is when reading the ads fails (after %i reads)', async (reads) => {
    const { reroll, day, prisma, publication } = setup();
    for (let i = 0; i < reads; i++) prisma.$queryRaw.mockResolvedValueOnce([]);
    prisma.$queryRaw.mockRejectedValue(new Error('database is away'));
    await expect(reroll()).rejects.toThrow('database is away');
    expect(day()).toEqual(before);
    expect(publication.returnManagedPostToDraft).not.toHaveBeenCalled();
  });

  it('keeps the post under an ad and rerolls only the rest', async () => {
    const { reroll, day, prisma } = setup();
    prisma.$queryRaw.mockResolvedValue(ad('07:00', '08:00'));
    await reroll();
    expect(day()).toEqual({ '07:30': 'first', '09:00': 'draft' });
  });

  it('keeps a post the plan has no slot for', async () => {
    const { reroll, day } = setup({ slots: [slot('slot-1', '09:30')] });
    await reroll();
    expect(Object.keys(day())).toEqual(expect.arrayContaining(['07:30', '09:00']));
  });

  it('puts the posts back when a later one cannot be withdrawn', async () => {
    const { reroll, day, publication, byId } = setup();
    publication.returnManagedPostToDraft
      .mockImplementationOnce((_u, _c, id) =>
        Promise.resolve(Object.assign(byId(id), { status: 'DRAFT', scheduledAt: null })))
      .mockRejectedValueOnce(new Error('Telegram is away'));
    await expect(reroll()).rejects.toThrow('Telegram is away');
    expect(day()).toEqual(before);
  });

  it('puts the posts back the way they were scheduled when the new schedule fails', async () => {
    const { reroll, day, bulk, publication, byId } = setup();
    Object.assign(byId('first'), { scheduleMode: 'LOCAL', botOnlySchedule: true });
    bulk.scheduleManagedPostsBatch.mockRejectedValueOnce(new Error('time is taken'));
    await expect(reroll()).rejects.toThrow('time is taken');
    expect(day()).toEqual(before);
    expect(publication.scheduleManagedPost.mock.calls.map((call) => [call[2], call[5]]))
      .toEqual([['first', true], ['second', false]]);
  });

  it('fills the time of a post that failed with a withdrawn one', async () => {
    const { reroll, day, bulk, place } = setup();
    bulk.scheduleManagedPostsBatch.mockImplementationOnce((_u, _c, { items }) => {
      place(items[0].postId, items[0].scheduledAt);
      return Promise.resolve({ results: items.map(({ postId }, i) => ({ postId, success: i === 0 })) });
    });
    await reroll();
    // 'second' took 07:30, 'draft' failed at 09:00.
    expect(day()).toEqual({ '07:30': 'second', '09:00': 'first' });
  });

  it('names the posts it could not put back', async () => {
    const { reroll, bulk, publication } = setup();
    bulk.scheduleManagedPostsBatch.mockRejectedValueOnce(new Error('time is taken'));
    publication.scheduleManagedPost.mockRejectedValueOnce(new Error('still away'));
    await expect(reroll()).rejects.toThrow('Posts left without a schedule: first');
  });

  it('does not touch a post sold as an ad', async () => {
    const { reroll, day, byId } = setup();
    byId('first').adSale = true;
    await reroll();
    expect(day()['07:30']).toBe('first');
  });
});
