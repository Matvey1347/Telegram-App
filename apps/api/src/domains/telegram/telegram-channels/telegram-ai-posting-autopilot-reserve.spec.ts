import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';

type Draft = { id: string; text: string };
type Batch = { count: number; call: number; rubricIds?: string[] };
type Outcome = {
  texts: string[];
  failures?: string[];
  unknownImageCost?: boolean;
  operations?: { status: string }[];
};

const NOW = new Date('2026-12-21T00:00:00Z');
const morning = (day: number) => `2026-12-${day}T07:10:00.000Z`;
const night = (day: number) => `2026-12-${day}T18:10:00.000Z`;
const texts = (count: number, text = 'Пост') => Array.from({ length: count }, () => text);

/** Channel with an in-memory stock: only saved drafts enter it and only accepted schedules leave it. */
function channel(options: {
  title?: string;
  ready: string[];
  target?: number;
  slots?: string[];
  mode?: string;
  configuration?: object;
  generate: (batch: Batch) => Outcome | Promise<Outcome>;
}) {
  let sequence = 0;
  const stock: Draft[] = options.ready.map((text) => ({ id: `old-${++sequence}`, text }));
  const scheduled: { id: string; at: string }[] = [];
  const runs = new Map<string, string[]>();
  const operations: { status: string }[] = [];
  const settings = {
    findFirst: jest.fn().mockResolvedValue({
      id: 'settings',
      mode: options.mode ?? 'AUTOPILOT',
      draftExpirationDays: 60,
      configuration: { autopilotStockTarget: options.target, ...options.configuration },
    }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = {
    telegramAiPostingSettings: settings,
    workspaceMember: { findFirst: jest.fn().mockResolvedValue({ userId: 'owner' }) },
    telegramChannel: { findFirst: jest.fn().mockResolvedValue({ title: options.title ?? 'Техніка' }) },
    telegramChannelPublicationScheduleAssignment: {
      findFirst: jest.fn().mockResolvedValue({
        selectionMode: 'FULL', selectedSlots: [], schedule: { slots: [{ id: 'slot', time: '18:00' }] },
      }),
    },
    aiWorkspaceConfig: {
      findUnique: jest.fn().mockResolvedValue({ enabled: true, automaticEnabled: true, aiPostingUnlimited: true }),
    },
    aiCategoryConfig: { findMany: jest.fn().mockResolvedValue([{}, {}, {}, {}]) },
    telegramManagedPost: {
      count: jest.fn(async () => stock.length),
      findMany: jest.fn(async ({ where, orderBy, take }) => {
        const rows = stock.filter(({ id }) => !where.id.notIn.includes(id));
        return (orderBy[0].createdAt === 'desc' ? rows.reverse() : rows).slice(0, take);
      }),
    },
    telegramAiPostingAutopilotRun: { update: jest.fn() },
    telegramAiPostingAutopilotStage: { create: jest.fn() },
    aiOperation: {
      findFirst: jest.fn(({ where }) => Promise.resolve(operations.find(({ status }) =>
        where.status.in.includes(status)) ?? null)),
    },
    telegramAiPostingTestRun: { findFirst: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const batches: Batch[] = [];
  const generator = {
    generate: jest.fn(async (...args: unknown[]) => {
      const batch: Batch = { count: args[2] as number, call: batches.length, rubricIds: args[9] as string[] };
      batches.push(batch);
      const { texts: kept, failures = [], ...rest } = await options.generate(batch);
      const runId = `run-${batch.call}`;
      runs.set(runId, kept);
      return {
        runId, version: 1, operations: [], ...rest,
        failures: failures.map((code) => ({ code })),
        generated: kept.map(() => ({ imageUrl: 'image', mediaReadiness: 'READY' })),
      };
    }),
  };
  const reviewPublication = jest.fn(async (
    _user: string, _channel: string, runId: string, index: number, version: number, action: string,
  ): Promise<{ version: number; publications?: { savedPostId: string | null }[] }> => {
    if (action === 'approve') return { version: version + 1 };
    const id = `new-${++sequence}`;
    stock.push({ id, text: runs.get(runId)![index] });
    const publications: { savedPostId: string | null }[] = [];
    publications[index] = { savedPostId: id };
    return { version: version + 1, publications };
  });
  const publication = {
    scheduleManagedPost: jest.fn(async (_user: string, _channel: string, id: string, dto: { scheduledAt: string }) => {
      stock.splice(stock.findIndex((draft) => draft.id === id), 1);
      scheduled.push({ id, at: dto.scheduledAt });
      return { scheduleMode: 'LOCAL' };
    }),
  };
  const calendar = {
    occurrencesByChannels: jest.fn().mockResolvedValue({
      channel: (options.slots ?? []).map((scheduledAt) => ({
        kind: 'CONTENT', state: 'AVAILABLE', slotId: 'slot', timezone: 'Europe/Kyiv', scheduledAt,
      })),
    }),
  };
  const service = () => new TelegramAiPostingAutopilotChannelService(
    prisma as never, generator as never, { reviewPublication } as never,
    calendar as never, publication as never, { require: jest.fn() } as never,
  );
  return {
    stock, scheduled, batches, operations, settings, calendar, publication, reviewPublication,
    run: (runId = 'run') => service().run('workspace', 'channel', runId, 'worker'),
    /** Runs a restarted worker at the given time with the summary its predecessor persisted. */
    async runAt(at: string, runId = at) {
      jest.setSystemTime(new Date(at));
      const result = await service().run('workspace', 'channel', runId, 'worker');
      if (result.status !== 'STOPPED')
        settings.findFirst.mockResolvedValue({ ...await settings.findFirst(), autopilotLastSummary: result });
      return result;
    },
  };
}

describe('AI Posting Autopilot editorial reserve', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  const postcards = {
    title: 'Улюблені листівки',
    configuration: { rubrics: [{ id: 'night', name: 'Доброї ночі' }, { id: 'morning', name: 'Доброго ранку' }] },
  };

  it('fills the calendar of an empty Technique channel and leaves 150 ready drafts in one run', async () => {
    const slots = [22, 23, 24, 25].map(morning);
    const h = channel({ ready: [], slots, generate: ({ count }) => ({ texts: texts(count) }) });

    await expect(h.run()).resolves.toMatchObject({
      generated: 154, scheduled: 4, readyDrafts: 150, topUpPending: false, errors: [],
    });

    expect(h.scheduled.map(({ at }) => at).sort()).toEqual(slots);
    expect(Math.max(...h.batches.map(({ count }) => count))).toBe(10);
  });

  it.each([
    { ready: 149, slots: [], generated: 1 },
    { ready: 150, slots: [22, 23], generated: 2 },
    { ready: 150, slots: [], generated: 0 },
    { ready: 152, slots: [22, 23], generated: 0 },
  ])('buys only the deficit left after scheduling ($ready ready, slots $slots)', async ({ ready, slots, generated }) => {
    const h = channel({
      ready: texts(ready), slots: slots.map(morning), generate: ({ count }) => ({ texts: texts(count) }),
    });

    await expect(h.run()).resolves.toMatchObject({ generated, scheduled: slots.length, readyDrafts: 150 });

    expect(h.batches.reduce((sum, { count }) => sum + count, 0)).toBe(generated);
  });

  it('fills a postcard daypart gap before restoring the general reserve in the same run', async () => {
    const h = channel({
      ...postcards, target: 200, ready: texts(180, 'Гарного дня!'), slots: [night(22)],
      generate: ({ count, rubricIds }) => {
        // The gap is already secured when the general reserve is bought.
        if (!rubricIds) expect(h.scheduled.map(({ at }) => at)).toEqual([night(22)]);
        return { texts: texts(count, rubricIds ? 'Доброї ночі!' : 'Гарного дня!') };
      },
    });

    await expect(h.run()).resolves.toMatchObject({ generated: 21, scheduled: 1, readyDrafts: 200, errors: [] });

    expect(h.batches.map(({ count, rubricIds }) => [count, rubricIds])).toEqual([
      [1, ['night']], [10, undefined], [10, undefined],
    ]);
  });

  it('replaces the postcards that general stock places into the remaining gaps', async () => {
    const slots = [22, 23, 24, 25, 26, 27].map(night);
    const h = channel({
      ...postcards, target: 200, ready: texts(195, 'Гарного дня!'), slots,
      generate: ({ count }) => ({ texts: texts(count, 'Доброї ночі!') }),
    });

    await expect(h.run()).resolves.toMatchObject({ scheduled: 6, generated: 11, readyDrafts: 200 });

    expect(h.scheduled.map(({ at }) => at).sort()).toEqual(slots);
    // Four targeted attempts, the stock deficit, then the two drafts moved into the last gaps.
    expect(h.batches.map(({ count }) => count)).toEqual([4, 5, 2]);
  });

  it('continues with the general reserve after a targeted postcard is rejected', async () => {
    const h = channel({
      ...postcards, target: 200, ready: texts(195, 'Гарного дня!'), slots: [night(22)],
      generate: ({ count, rubricIds }) => {
        if (rubricIds) throw new BadGatewayException({
          code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: [{ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' }],
        });
        return { texts: texts(count, 'Гарного дня!') };
      },
    });

    await expect(h.run()).resolves.toMatchObject({
      scheduled: 0, generated: 5, readyDrafts: 200, status: 'PARTIAL', errors: ['IMAGE_GENERATION_FAILED'],
      refillThrough: expect.any(String), nextCheckHours: 24,
    });
  });

  it('replaces rejected drafts, including a wholly rejected last portion', async () => {
    const h = channel({
      ready: texts(140),
      generate: ({ count, call }) => {
        if (call === 1) throw new BadGatewayException({
          code: 'AI_POSTING_NO_DRAFTS_CREATED',
          failures: texts(count).map(() => ({ code: 'AI_POSTING_REVIEW_REJECTED' })),
        });
        const kept = call === 0 ? 7 : count;
        return { texts: texts(kept), failures: texts(count - kept, 'AI_POSTING_IMAGE_QUALITY_INVALID') };
      },
    });

    await expect(h.run()).resolves.toMatchObject({
      generated: 10, readyDrafts: 150, topUpPending: false, errorCount: 6,
    });

    expect(h.batches.map(({ count }) => count)).toEqual([10, 3, 3]);
  });

  it('spends at most twice the deficit when most drafts are rejected', async () => {
    const h = channel({
      ready: texts(130),
      generate: ({ count }) => ({ texts: texts(1), failures: texts(count - 1, 'AI_POSTING_IMAGE_QUALITY_INVALID') }),
    });

    await expect(h.run()).resolves.toMatchObject({ status: 'PARTIAL', generated: 4, readyDrafts: 134, topUpPending: true });

    expect(h.batches.map(({ count }) => count)).toEqual([10, 10, 10, 10]);
  });

  it('stops after ten attempts in a row without a saved draft', async () => {
    const h = channel({
      ready: texts(100),
      generate: ({ count }) => ({ texts: [], failures: texts(count, 'AI_POSTING_IMAGE_QUALITY_INVALID') }),
    });

    await expect(h.run()).resolves.toMatchObject({ status: 'PARTIAL', generated: 0, topUpPending: true });

    expect(h.batches).toHaveLength(1);
  });

  it.each<[string, Omit<Outcome, 'texts'>, string]>([
    ['an exhausted budget', { failures: ['AI_BUDGET_EXHAUSTED'] }, 'AI_BUDGET_OR_QUOTA'],
    ['exhausted capacity', { failures: ['AI_CAPACITY_EXHAUSTED'] }, 'AI_API_UNAVAILABLE'],
    ['an image provider failure', { failures: ['AI_POSTING_IMAGE_PROVIDER_FAILED'] }, 'AI_API_UNAVAILABLE'],
    ['an unavailable text provider', { failures: ['AI_POSTING_TEXT_PROVIDER_UNAVAILABLE'] }, 'AI_API_UNAVAILABLE'],
    ['a rate-limited text provider', { failures: ['AI_POSTING_TEXT_PROVIDER_RATE_LIMITED'] }, 'AI_BUDGET_OR_QUOTA'],
    ['a lost review connection', { failures: ['AI_POSTING_REVIEW_PROVIDER_TRANSPORT'] }, 'AI_API_UNAVAILABLE'],
    ['a failed token count', { failures: ['AI_POSTING_TEXT_TOKEN_COUNT_UNAVAILABLE'] }, 'AI_API_UNAVAILABLE'],
    ['an uncertain text settlement', { failures: ['AI_SETTLEMENT_UNCERTAIN'] }, 'AI_SETTLEMENT_UNCERTAIN'],
    ['an uncertain image settlement', { unknownImageCost: true }, 'AI_SETTLEMENT_UNCERTAIN'],
    ['an operation with an unknown outcome', { operations: [{ status: 'UNKNOWN' }] }, 'AI_SETTLEMENT_UNCERTAIN'],
  ])('keeps the saved drafts and buys nothing more after %s', async (_name, outcome, error) => {
    for (const setup of [{}, { ...postcards, slots: [night(22), morning(22)] }]) {
      const h = channel({ ready: [], ...setup, generate: () => ({ texts: texts(1), ...outcome }) });

      const result = await h.run();

      expect(result).toMatchObject({ status: 'PARTIAL', generated: 1, readyDrafts: 1, topUpPending: true, nextCheckHours: 6 });
      expect(result.errors).toContain(error);
      expect(h.batches).toHaveLength(1);
    }
  });

  it('stops when a whole batch ends with an uncertain settlement', async () => {
    const h = channel({
      ready: texts(100),
      generate: () => { throw new ServiceUnavailableException('AI_SETTLEMENT_UNCERTAIN'); },
    });

    await expect(h.run()).resolves.toMatchObject({ errors: ['AI_SETTLEMENT_UNCERTAIN'], generated: 0 });

    expect(h.batches).toHaveLength(1);
  });

  it('stops buying when a wholly rejected batch hides an unknown operation', async () => {
    const h = channel({
      ...postcards, ready: [], slots: [night(22), morning(23)],
      generate: () => {
        throw Object.assign(new BadGatewayException({
          code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: [{ code: 'AI_POSTING_TEXT_PROVIDER_FAILED' }],
        }), { postingOperations: [{ status: 'UNKNOWN' }] });
      },
    });

    const result = await h.run();

    expect(result.errors).toContain('AI_SETTLEMENT_UNCERTAIN');
    expect(h.batches).toHaveLength(1);
  });

  describe('a batch whose plan is rejected', () => {
    const settled = { stage: 'planning', status: 'SUCCEEDED', pricingStatus: 'PRICED', actualCost: '0.01' };
    const rejectPlan = (operations?: object[]) => {
      throw Object.assign(new BadGatewayException('AI_POSTING_PLAN_INVALID'), { postingOperations: operations });
    };

    it('continues to the reserve after a saved batch when every planning charge is settled', async () => {
      const h = channel({
        ready: texts(135),
        generate: ({ count, call }) => call === 1 ? rejectPlan([settled, settled]) : { texts: texts(count) },
      });

      await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
        generated: 15, readyDrafts: 150, topUpPending: false, stockRefilledOn: '2026-12-21',
      });

      expect(h.batches.map(({ count }) => count)).toEqual([10, 5, 5]);
    });

    it.each<[string, object[] | undefined]>([
      ['an unknown planning charge', [settled, { ...settled, status: 'UNKNOWN', pricingStatus: 'UNKNOWN', actualCost: null }]],
      ['a planning charge without a cost', [{ ...settled, actualCost: null }]],
      ['a failed planning request', [{ ...settled, status: 'FAILED' }]],
      ['no recorded operations', undefined],
    ])('buys nothing more after %s', async (_name, operations) => {
      const h = channel({
        ready: texts(135),
        generate: ({ count, call }) => call === 1 ? rejectPlan(operations) : { texts: texts(count) },
      });

      await expect(h.run()).resolves.toMatchObject({
        status: 'PARTIAL', generated: 10, readyDrafts: 145, topUpPending: true, nextCheckHours: 6,
      });

      expect(h.batches).toHaveLength(2);
    });

    it('replaces one rejected plan for ten drafts and still reaches the reserve', async () => {
      const h = channel({
        ready: texts(120),
        generate: ({ count, call }) => call === 1 ? rejectPlan([settled, settled]) : { texts: texts(count) },
      });

      await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
        generated: 30, readyDrafts: 150, topUpPending: false, stockRefilledOn: '2026-12-21',
      });

      expect(h.batches.map(({ count }) => count)).toEqual([10, 10, 10, 10]);
    });

    it.each([
      ['in a row', [0, 1], 0],
      ['with saved drafts in between', [0, 2], 10],
    ])('stops at the second rejected plan for ten drafts %s', async (_name, rejected, generated) => {
      const h = channel({
        ready: texts(50),
        generate: ({ count, call }) => rejected.includes(call) ? rejectPlan([settled, settled]) : { texts: texts(count) },
      });

      await expect(h.run()).resolves.toMatchObject({ generated, topUpPending: true, nextCheckHours: 6 });

      expect(h.batches).toHaveLength(rejected[1] + 1);
    });

    it('charges the replaced plan against the attempt limit of twice the deficit', async () => {
      const h = channel({
        ready: texts(140),
        generate: ({ count, call }) => call === 0 ? rejectPlan([settled, settled])
          : { texts: texts(1), failures: texts(count - 1, 'AI_POSTING_IMAGE_QUALITY_INVALID') },
      });

      await expect(h.run()).resolves.toMatchObject({ generated: 1, topUpPending: true });

      expect(h.batches.map(({ count }) => count)).toEqual([10, 10]);
    });

    it('buys nothing after an unknown plan for ten drafts', async () => {
      const h = channel({
        ready: texts(100),
        generate: () => rejectPlan([{ ...settled, status: 'UNKNOWN', actualCost: null }]),
      });

      await expect(h.run()).resolves.toMatchObject({ generated: 0, topUpPending: true });

      expect(h.batches).toHaveLength(1);
    });
  });

  it('stops when a paid draft is not confirmed as saved', async () => {
    const h = channel({ ready: texts(100), generate: ({ count }) => ({ texts: texts(count) }) });
    h.reviewPublication.mockResolvedValue({ version: 2, publications: [{ savedPostId: null }] });

    await expect(h.run()).resolves.toMatchObject({ status: 'PARTIAL', generated: 0, topUpPending: true });

    expect(h.batches).toHaveLength(1);
  });

  it('neither saves, schedules nor buys more once the lease is lost', async () => {
    const h = channel({
      ...postcards, ready: [], slots: [night(22)],
      generate: ({ count }) => {
        h.settings.findFirst.mockResolvedValue(null);
        return { texts: texts(count, 'Доброї ночі!') };
      },
    });

    await expect(h.run()).resolves.toMatchObject({ status: 'STOPPED', generated: 0, scheduled: 0 });

    expect(h.batches).toHaveLength(1);
    expect(h.reviewPublication).not.toHaveBeenCalled();
  });

  it('stops buying and scheduling after an uncertain publication outcome', async () => {
    const h = channel({
      ...postcards, ready: [], slots: [night(22), morning(23)],
      generate: ({ count, rubricIds }) => ({
        texts: texts(count, rubricIds?.[0] === 'night' ? 'Доброї ночі!' : 'Доброго ранку!'),
      }),
    });
    h.publication.scheduleManagedPost.mockRejectedValue(new Error('TELEGRAM_CONNECTION_LOST'));

    await expect(h.run()).resolves.toMatchObject({ scheduled: 0, errors: ['PUBLICATION_FAILED'] });

    expect(h.publication.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(h.batches.every(({ rubricIds }) => rubricIds)).toBe(true);
  });

  it('keeps an explicit stock-only channel free of paid calls below its target', async () => {
    const h = channel({
      ready: texts(20), slots: [morning(22)], configuration: { autopilotStockOnly: true },
      generate: () => ({ texts: [] }),
    });

    await expect(h.run()).resolves.toMatchObject({ scheduled: 1, generated: 0, readyDrafts: 19, errors: [] });

    expect(h.batches).toEqual([]);
  });

  it('refills once per Kyiv day, only schedules in between and catches up a missed morning', async () => {
    const h = channel({ ready: texts(140), generate: ({ count }) => ({ texts: texts(count) }) });
    await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
      generated: 10, stockRefilledOn: '2026-12-21', nextCheckHours: 24,
    });

    h.stock.splice(0, 20);
    await expect(h.runAt('2026-12-21T12:00:00Z')).resolves.toMatchObject({
      generated: 0, readyDrafts: 130, topUpPending: false, errors: [], nextCheckHours: 24,
    });
    await expect(h.runAt('2026-12-22T04:59:59Z')).resolves.toMatchObject({ generated: 0 });

    // The service was down at 07:00 and came back in the afternoon.
    await expect(h.runAt('2026-12-22T13:00:00Z')).resolves.toMatchObject({
      generated: 20, readyDrafts: 150, stockRefilledOn: '2026-12-22',
    });
    await expect(h.runAt('2026-12-22T15:00:00Z')).resolves.toMatchObject({ generated: 0 });
  });

  it('resumes the remaining deficit of a confirmed partial refill at the retry', async () => {
    const h = channel({
      ready: texts(130),
      generate: ({ count, call }) => call === 1
        ? { texts: texts(4), failures: ['AI_CAPACITY_EXHAUSTED'] }
        : { texts: texts(count) },
    });
    await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
      generated: 14, topUpPending: true, stockRefilledOn: null, nextCheckHours: 6,
    });

    await expect(h.runAt('2026-12-21T11:00:00Z')).resolves.toMatchObject({
      generated: 6, readyDrafts: 150, topUpPending: false, stockRefilledOn: '2026-12-21',
    });
  });

  it('retries a refill whose drafts were withdrawn while it was running', async () => {
    const h = channel({
      ready: texts(140),
      generate: ({ count, call }) => {
        if (call === 0) h.stock.splice(0, 3);
        return { texts: texts(count) };
      },
    });
    await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
      generated: 10, readyDrafts: 147, topUpPending: true, stockRefilledOn: null, nextCheckHours: 6,
    });
    expect(h.batches).toHaveLength(1);

    await expect(h.runAt('2026-12-21T11:00:00Z')).resolves.toMatchObject({
      generated: 3, readyDrafts: 150, topUpPending: false, stockRefilledOn: '2026-12-21', nextCheckHours: 24,
    });
  });

  it('keeps the day due when a draft is withdrawn from a full stock during a planning-only run', async () => {
    const h = channel({
      ready: texts(151), slots: [morning(22)], generate: ({ count }) => ({ texts: texts(count) }),
    });
    const schedule = h.publication.scheduleManagedPost.getMockImplementation()!;
    h.publication.scheduleManagedPost.mockImplementationOnce(async (...args) => {
      const result = await schedule(...args);
      h.stock.pop();
      return result;
    });

    await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
      generated: 0, readyDrafts: 149, topUpPending: true, stockRefilledOn: null, nextCheckHours: 6,
    });
  });

  it.each(['settled as UNKNOWN', 'left RUNNING by a crash'])(
    'buys nothing until a charge %s is reconciled, and keeps scheduling',
    async (cause) => {
      const crashed = cause.includes('crash');
      const h = channel({
        ready: texts(100), slots: [morning(23)],
        generate: ({ count, call }) => {
          if (call > 0) return { texts: texts(count) };
          h.operations.push({ status: crashed ? 'RUNNING' : 'UNKNOWN' });
          if (crashed) h.settings.findFirst.mockResolvedValueOnce(null);
          return { texts: texts(1), operations: h.operations };
        },
      });
      const first = await h.runAt('2026-12-21T05:00:00Z', 'first');
      expect(first.status).toBe(crashed ? 'STOPPED' : 'PARTIAL');

      h.calendar.occurrencesByChannels.mockResolvedValue({
        channel: [{ kind: 'CONTENT', state: 'AVAILABLE', slotId: 'slot', timezone: 'Europe/Kyiv', scheduledAt: morning(24) }],
      });
      for (const at of ['2026-12-21T11:00:00Z', '2026-12-22T05:00:00Z'])
        await expect(h.runAt(at)).resolves.toMatchObject({
          scheduled: 1, generated: 0, errors: ['AI_SETTLEMENT_UNCERTAIN'], nextCheckHours: 6,
        });
      expect(h.batches).toHaveLength(1);

      h.operations[0].status = 'RECONCILED';
      await expect(h.runAt('2026-12-22T11:00:00Z')).resolves.toMatchObject({
        readyDrafts: 150, stockRefilledOn: '2026-12-22', errors: [],
      });
    },
  );

  it('returns to a due refill soon after an owner batch', async () => {
    const h = channel({ ready: texts(140), generate: ({ count }) => ({ texts: texts(count) }) });
    h.settings.findFirst.mockResolvedValue({
      ...await h.settings.findFirst(), autopilotLastSummary: { batchRequest: { count: 1 } },
    });
    await expect(h.runAt('2026-12-21T05:00:00Z')).resolves.toMatchObject({
      generated: 1, stockRefilledOn: null, nextCheckHours: 2,
    });

    await expect(h.runAt('2026-12-21T07:00:00Z')).resolves.toMatchObject({ generated: 9, readyDrafts: 150 });
  });

  it.each([[99, 1], [100, 0]])('keeps the review-queue threshold for a REVIEW channel at %i drafts', async (ready, calls) => {
    const h = channel({ mode: 'REVIEW', ready: texts(ready), generate: ({ count }) => ({ texts: texts(count) }) });

    await h.run();

    expect(h.batches).toHaveLength(calls);
  });
});
