import {
  fitsDateWindow,
  readDateWindow,
  seasonTargets,
  seasonWindow,
} from './telegram-ai-posting-date-window';
import { channelHolidays } from './telegram-ai-posting-postcard-calendar';
import { loadAutopilotPostcardStock } from './telegram-ai-posting-postcard-slots';
import { takeDraftForSlot } from './telegram-ai-posting-vote-day-slots';

const women = 'cmtzk1agp000k12rihbrl3d48';
const neutral = 'cmrz8q0uo0004r3rifn43bhb3';
const business = 'cmt0fz9g1a1780lnvi9uax4gu';
const winter = seasonWindow('2027-01-15');
const summer = seasonWindow('2027-07-15');

describe('date window of an automatic draft', () => {
  it('fits only its season or its exact day, and any day without a window', () => {
    expect(
      ['2027-06-01', '2027-08-31', '2028-07-01'].every((day) =>
        fitsDateWindow(summer, day),
      ),
    ).toBe(true);
    expect(
      ['2027-05-31', '2027-09-01', '2027-12-25'].some((day) =>
        fitsDateWindow(summer, day),
      ),
    ).toBe(false);
    const eighth = { date: '2027-03-08', occasion: 'Міжнародний жіночий день' };
    expect(
      ['2027-03-07', '2027-03-08', '2028-03-08'].map((day) =>
        fitsDateWindow(eighth, day),
      ),
    ).toEqual([false, true, false]);
    expect(fitsDateWindow(undefined, '2027-07-01')).toBe(true);
    expect([
      readDateWindow({ month: 13 }),
      readDateWindow({ date: 'soon' }),
      readDateWindow(null),
    ]).toEqual([undefined, undefined, undefined]);
    expect(readDateWindow(summer)).toEqual(summer);
  });

  it('never gives a summer slot to a winter draft, even to keep a preferred length', () => {
    const slot = { scheduledAt: '2027-07-10T09:00:00Z' };
    const take = (
      pending: {
        id: string;
        vote: boolean;
        lengthId?: string;
        window?: typeof winter;
      }[],
    ) =>
      takeDraftForSlot(
        pending,
        slot,
        () => '2027-07-10',
        new Set(),
        () => ['long'],
        ({ window }) => fitsDateWindow(window, '2027-07-10'),
      );
    const old = { id: 'winter', vote: false, lengthId: 'long', window: winter };
    expect(
      take([
        old,
        { id: 'summer', vote: false, lengthId: 'short', window: summer },
      ]),
    ).toBe('summer');
    expect(take([old, { id: 'undated', vote: false }])).toBe('undated');
    expect(take([old])).toBeUndefined();
  });

  it("picks a postcard of the slot's season and leaves holiday cards to their day", async () => {
    const card = (id: string, dateWindow?: unknown) => ({
      id,
      text: 'Доброго ранку!',
      imageUrls: ['x'],
      mediaItems: [],
      aiPostingGeneration: { modelUsage: { dateWindow } },
    });
    const next = await loadAutopilotPostcardStock(
      {
        telegramManagedPost: {
          findMany: async () => [
            card('winter', winter),
            card('holiday', { date: '2027-07-10', occasion: 'Свято' }),
            card('summer', summer),
            card('undated'),
          ],
        },
      } as never,
      {},
      new Set(),
    );
    const slot = { scheduledAt: '2027-07-10T06:10:00Z' } as never;
    expect([next(slot), next(slot), next(slot)]).toEqual([
      'undated',
      'summer',
      undefined,
    ]);
  });

  it("asks for the seasons of the slots the stock cannot cover, not for today's", () => {
    const targets = seasonTargets({
      openDays: ['2027-05-30', '2027-05-31', '2027-06-01'],
      nextDay: '2027-06-02',
      perDay: 1,
      amount: 3,
      stock: [
        seasonWindow('2027-04-01'),
        undefined,
        summer,
        winter,
        { date: '2027-08-24', occasion: 'Свято' },
      ],
    });
    // Spring and undated stock cover May, the summer draft covers 1 June.
    expect(targets).toEqual([
      seasonWindow('2027-06-02'),
      seasonWindow('2027-06-03'),
      seasonWindow('2027-06-04'),
    ]);
  });
});

describe('holidays of a channel', () => {
  const year = (channel: string) =>
    channelHolidays(
      channel,
      new Date('2027-01-01T10:00:00Z'),
      new Date('2028-01-02T10:00:00Z'),
      'Europe/Kyiv',
    ).map(({ date, occasion }) => `${date} ${occasion}`);
  const common = [
    '2027-05-02 Великдень',
    '2027-08-24 День Незалежності України',
    '2027-10-01 День захисників і захисниць України та Покрова',
    '2027-12-25 Різдво Христове',
    '2028-01-01 Новий рік',
  ];

  it('follows the 2027 calendar and the kind of channel', () => {
    expect(year(business)).toEqual(common);
    const general = [
      ...common,
      '2027-02-14 День святого Валентина',
      '2027-05-20 День вишиванки',
      '2027-12-06 День святого Миколая',
    ];
    expect(year(neutral)).toEqual(general.sort());
    expect(year(women)).toEqual(
      [
        ...general,
        '2027-03-08 Міжнародний жіночий день',
        '2027-05-09 День матері',
      ].sort(),
    );
    expect(year('another-channel')).toEqual([]);
  });

  it('counts movable days by year and covers a horizon that ends two calendar years ahead', () => {
    const days = channelHolidays(
      women,
      new Date('2027-12-20T10:00:00Z'),
      new Date('2029-01-20T10:00:00Z'),
      'Europe/Kyiv',
    ).map(({ date }) => date);
    expect(days).toEqual(
      expect.arrayContaining([
        '2028-04-16',
        '2028-05-14',
        '2028-05-18',
        '2029-01-01',
      ]),
    );
  });

  it('keeps only the main holiday of a day', () => {
    // In 2078 Easter falls on Mother's Day.
    const days = channelHolidays(
      women,
      new Date('2078-05-01T10:00:00Z'),
      new Date('2078-05-15T10:00:00Z'),
      'Europe/Kyiv',
    );
    expect(days).toEqual([{ date: '2078-05-08', occasion: 'Великдень' }]);
  });
});
