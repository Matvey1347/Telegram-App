import type { AgentPlanItemView } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AgentRunContext } from '../agents/agent-registry';
import type { SalesAgentDataService } from './sales-agent-data.service';
import { adMoves, channelAdLoad, loadDays } from './sales-agent-load';
import type { SalesAgentPlanService } from './sales-agent-plan.service';
import {
  LOAD_DAYS,
  salesDrafts,
  salesReport,
  type SalesSnapshot,
} from './sales-agent-report';
import { SalesAgentWorker } from './sales-agent.worker';

const timezone = 'Europe/Warsaw';
const now = new Date('2030-01-01T10:00:00.000Z');
const days = loadDays(now, LOAD_DAYS, timezone);
const ad = (client: string, at: string, over = {}) => ({
  channelId: 'a',
  client,
  scheduledAt: new Date(at),
  published: false,
  ...over,
});
const channel = { id: 'a', title: 'Канал А', maxAdsPerDay: 1 };
const loads = (ads: ReturnType<typeof ad>[], over = {}) =>
  channelAdLoad([{ ...channel, ...over }], ads, days, timezone);
const data = (over: Partial<SalesSnapshot> = {}): SalesSnapshot => ({
  now,
  timezone,
  loads: loads([]),
  unpaid: [],
  history: [],
  ...over,
});
const crowd = [
  ad('Первый', '2030-01-05T08:00:00.000Z'),
  ad('Второй', '2030-01-05T17:00:00.000Z'),
  ad('Третий', '2030-01-06T08:00:00.000Z'),
];

describe('ad load of a channel', () => {
  it('counts days by the workspace clock and keeps the day after the change of year', () => {
    // 23:30 UTC on the 4th is already the 5th in Warsaw.
    const [load] = loads([
      ad('Первый', '2030-01-04T23:30:00.000Z'),
      ad('Второй', '2030-01-05T17:00:00.000Z'),
    ]);
    expect(load.overloaded).toEqual(['2030-01-05']);
    expect(load.days.size).toBe(LOAD_DAYS);
    expect(loadDays(new Date('2030-12-31T23:30:00.000Z'), 2, timezone)).toEqual(
      ['2031-01-01', '2031-01-02'],
    );
  });

  it('moves the latest ad to the nearest day that still has room', () => {
    const moves = adMoves(loads(crowd)[0], now);
    expect(moves.map(({ placement, to }) => [placement.client, to])).toEqual([
      // The 6th is taken, so the 4th is the nearest.
      ['Второй', '2030-01-04'],
    ]);
  });

  it('does not offer one free day twice, nor today, nor a published ad', () => {
    const [load] = loads([
      ad('Вышла', '2030-01-02T07:00:00.000Z', { published: true }),
      ad('Второй', '2030-01-02T08:00:00.000Z'),
      ad('Третий', '2030-01-02T09:00:00.000Z'),
    ]);
    expect(
      adMoves(load, now).map(({ placement, to }) => [placement.client, to]),
    ).toEqual([
      ['Второй', '2030-01-03'],
      ['Третий', '2030-01-04'],
    ]);
  });

  it('says so when the window has no room', () => {
    const full = days.map((day) => ad('Клиент', `${day}T10:00:00.000Z`));
    const [load] = loads([...full, ad('Лишний', `${days[3]}T12:00:00.000Z`)]);
    expect(adMoves(load, now)).toMatchObject([
      { placement: { client: 'Лишний' }, to: null },
    ]);
  });

  it('respects the limit of the channel', () => {
    expect(loads(crowd, { maxAdsPerDay: 2 })[0].overloaded).toEqual([]);
  });
});

describe('advice about deals', () => {
  it('asks about the payment, offers a new day and never starts anything', () => {
    const drafts = salesDrafts(
      data({
        loads: loads(crowd),
        unpaid: [
          {
            client: 'Первый',
            amounts: [{ amount: 5000, currency: 'UAH' }],
            at: new Date('2030-01-03T08:00:00.000Z'),
          },
        ],
      }),
    );
    expect(drafts.map(({ title }) => title)).toEqual([
      expect.stringMatching(
        /^Уточнить оплату 5\s000 UAH у «Первый» за рекламу 3 января$/,
      ),
      'Перенести рекламу «Второй» с 5 января, 18:00 в канале «Канал А»',
    ]);
    expect(drafts[1].reason).toContain('Ближайший день с местом: 4 января');
    expect(drafts[1].evidence).toEqual(['Реклам 5 января: 2, норма в день: 1']);
    expect(drafts.every(({ command }) => command === null)).toBe(true);
  });

  it('offers an empty channel to past clients only when it has sold before', () => {
    const history = [
      {
        channelId: 'a',
        ads: 2,
        clients: [{ name: 'Первый', at: new Date('2029-12-20T08:00:00.000Z') }],
      },
    ];
    expect(salesDrafts(data())).toEqual([]);
    expect(salesDrafts(data({ loads: loads(crowd), history }))).toHaveLength(1);
    expect(salesDrafts(data({ history }))).toMatchObject([
      {
        title: 'Предложить прежним клиентам рекламу в канале «Канал А»',
        evidence: ['Реклам за 90 дней: 2', '«Первый», 20 декабря'],
      },
    ]);
  });

  it('keeps two deals of one client on one day apart', () => {
    const at = new Date('2030-01-03T08:00:00.000Z');
    const deal = (amount: number) => ({
      client: 'Первый',
      amounts: [{ amount, currency: 'UAH' }],
      at,
    });
    expect(salesDrafts(data({ unpaid: [deal(500), deal(700)] }))).toHaveLength(
      2,
    );
  });

  it('reports the load and the crowded day', () => {
    const snapshot = data({ loads: loads(crowd) });
    const { report } = salesReport(snapshot, salesDrafts(snapshot), false);
    expect(report.summary).toBe(
      'Реклам на 14 дней: 3, каналов с рекламой: 1 из 1. Перегружены: «Канал А». Предложений: 1.',
    );
    expect(report.sections[0].items).toEqual([
      '«Канал А»: реклам 3, норма в день 1, 5 января стоит 2',
    ]);
  });
});

describe('SalesAgentWorker', () => {
  const title =
    'Перенести рекламу «Второй» с 5 января, 18:00 в канале «Канал А»';
  const run = async (
    plan: Pick<AgentPlanItemView, 'title' | 'status'>[],
    context: Partial<AgentRunContext> = {},
    snapshot = data({ loads: loads(crowd) }),
  ) => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    const complete = jest.fn().mockResolvedValue(undefined);
    const ask = jest.fn();
    const worker = new SalesAgentWorker(
      {
        $transaction: (write: (tx: object) => Promise<void>) => write({}),
      } as unknown as PrismaService,
      {
        snapshot: () => Promise.resolve(snapshot),
      } as unknown as SalesAgentDataService,
      {
        items: () => Promise.resolve(plan),
        refresh,
      } as unknown as SalesAgentPlanService,
    );
    const result = await worker.run({
      workspaceId: 'w',
      now,
      trigger: 'SCHEDULE',
      dryRun: false,
      assertActive: () => Promise.resolve(),
      complete,
      ask,
      ...context,
    } as AgentRunContext);
    expect(ask).not.toHaveBeenCalled();
    return { result, refresh, complete };
  };

  it('writes new advice together with the report', async () => {
    const { result, refresh, complete } = await run([]);
    expect(refresh.mock.calls).toMatchObject([[{}, 'w', [{ title }]]]);
    expect(complete).toHaveBeenCalledWith({}, result);
    expect(result.quiet).toBe(false);
  });

  it('stays quiet about advice that is already waiting', async () => {
    const { result, refresh } = await run([{ title, status: 'PROPOSED' }]);
    expect(result.quiet).toBe(true);
    expect(refresh.mock.calls).toMatchObject([[{}, 'w', [{ title }]]]);
  });

  it.each(['ACCEPTED', 'REJECTED', 'DONE'] as const)(
    'does not repeat a line the owner has decided about: %s',
    async (status) => {
      const { refresh, result } = await run([{ title, status }]);
      expect(refresh.mock.calls).toEqual([[{}, 'w', []]]);
      expect(result.report.summary).toContain('Предложений нет');
    },
  );

  it('gives the places of decided lines to new advice', async () => {
    const unpaid = Array.from({ length: 15 }, (_, index) => ({
      client: `Клиент ${index}`,
      amounts: [{ amount: 500, currency: 'UAH' }],
      at: new Date('2030-01-03T08:00:00.000Z'),
    }));
    const snapshot = data({ loads: loads(crowd), unpaid });
    const first = salesDrafts(snapshot);
    expect(first).toHaveLength(15);
    const { refresh } = await run(
      first.map((draft) => ({ title: draft.title, status: 'REJECTED' })),
      {},
      snapshot,
    );
    expect(refresh.mock.calls).toMatchObject([[{}, 'w', [{ title }]]]);
  });

  it('writes nothing in a preview', async () => {
    const { refresh, complete, result } = await run([], {
      dryRun: true,
      trigger: 'MANUAL',
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(result.report.sections).toHaveLength(2);
  });
});
