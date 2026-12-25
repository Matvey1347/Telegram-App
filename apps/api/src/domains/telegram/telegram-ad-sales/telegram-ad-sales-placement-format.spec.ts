import type { TelegramAdSalePlacement } from '@prisma/client';
import {
  chosenPlacementFormat,
  managedPostDeleteAfterHours,
} from './telegram-ad-sales-placement-format';

const product48 = {
  id: 'format-48',
  name: '1/48',
  topDurationMinutes: 60,
  feedDurationHours: 48,
  deleteAfterHours: 48,
  isPermanent: false,
};

function setup(
  data: Partial<TelegramAdSalePlacement> = {},
  product: object | null = product48,
) {
  const findFirst = jest.fn().mockResolvedValue(product);
  const placement = {
    id: 'placement-1',
    workspaceId: 'ws-1',
    telegramChannelId: 'channel-1',
    telegramAdProductId: 'format-48',
    topDurationMinutesSnapshot: 60,
    status: 'SCHEDULED',
    publishedAt: null,
    telegramPostId: null,
    deletedAt: null,
    ...data,
  } as TelegramAdSalePlacement;
  const choose = (dto: Parameters<typeof chosenPlacementFormat>[2]) =>
    chosenPlacementFormat(
      { telegramAdProduct: { findFirst } } as never,
      placement,
      dto,
    );
  return { choose, findFirst };
}

/** The time on top alone: the sold feed and removal are not part of the change. */
const top = (topDurationMinutesSnapshot: number) => ({
  telegramAdProductId: 'format-48',
  topDurationMinutesSnapshot,
});
const terms = (topDurationMinutesSnapshot: number) => ({
  ...top(topDurationMinutesSnapshot),
  feedDurationHoursSnapshot: 48,
  deleteAfterHoursSnapshot: 48,
  isPermanentSnapshot: false,
});

describe('chosenPlacementFormat', () => {
  it('switches between 1/48 and 2/48 without leaving the channel format', async () => {
    await expect(setup().choose({ topDurationMinutes: 120 })).resolves.toEqual(
      top(120),
    );
    await expect(
      setup({ topDurationMinutesSnapshot: 120 }).choose({
        telegramAdProductId: 'format-48',
        topDurationMinutes: 60,
      }),
    ).resolves.toEqual(top(60));
  });

  it('takes one hour on top when another format is chosen without a time', async () => {
    await expect(
      setup({
        telegramAdProductId: 'format-24',
        topDurationMinutesSnapshot: 120,
      }).choose({ telegramAdProductId: 'format-48' }),
    ).resolves.toEqual(terms(60));
  });

  it.each([
    [{}],
    [{ telegramAdProductId: 'format-48' }],
    [{ topDurationMinutes: 60 }],
    [{ telegramAdProductId: 'format-48', topDurationMinutes: null }],
    [{ feedDurationHours: 24, isPermanent: true }],
  ])('is not an edit when nothing differs: %j', async (dto) => {
    const { choose, findFirst } = setup({ status: 'PUBLISHED' });
    await expect(choose(dto)).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('changes only the time on top of the same format and never reads its present terms', async () => {
    // Sold with 48 hours; the channel's format was changed to 24 hours since.
    const { choose, findFirst } = setup(
      { feedDurationHoursSnapshot: 48, deleteAfterHoursSnapshot: 48 },
      { ...product48, feedDurationHours: 24, deleteAfterHours: 24 },
    );
    for (const minutes of [120, 180, 45])
      await expect(
        choose({
          telegramAdProductId: 'format-48',
          topDurationMinutes: minutes,
          feedDurationHours: 24,
        }),
      ).resolves.toEqual(top(minutes));
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('finds another format only while it is on sale in this channel', async () => {
    const other = setup({}, null);
    await expect(
      other.choose({ telegramAdProductId: 'format-72' }),
    ).rejects.toThrow('not found');
    expect(other.findFirst.mock.calls).toEqual([
      [
        {
          where: {
            id: 'format-72',
            workspaceId: 'ws-1',
            telegramChannelId: 'channel-1',
            isActive: true,
          },
        },
      ],
    ]);
  });

  it('turns "no auto-delete" of a deal without a format into 48 hours', async () => {
    const permanent = {
      telegramAdProductId: null,
      feedDurationHoursSnapshot: null,
      deleteAfterHoursSnapshot: null,
      isPermanentSnapshot: true,
    };
    // What the web sends: the feed alone, without `isPermanent: false`.
    await expect(
      setup(permanent).choose({
        telegramAdProductId: null,
        feedDurationHours: 48,
      }),
    ).resolves.toEqual({ ...terms(60), telegramAdProductId: null });
  });

  it('clears the feed of a deal without a format only when that is said', async () => {
    const sold = {
      telegramAdProductId: null,
      topDurationMinutesSnapshot: 60,
      feedDurationHoursSnapshot: 48,
      deleteAfterHoursSnapshot: 48,
      isPermanentSnapshot: false,
    };
    await expect(
      setup(sold).choose({
        telegramAdProductId: null,
        feedDurationHours: null,
      }),
    ).resolves.toEqual({
      telegramAdProductId: null,
      topDurationMinutesSnapshot: null,
      feedDurationHoursSnapshot: null,
      deleteAfterHoursSnapshot: null,
      isPermanentSnapshot: false,
    });
    // A tab opened before this change sends the empty format with every save.
    await expect(
      setup(sold).choose({ telegramAdProductId: null }),
    ).resolves.toBeUndefined();
  });

  it('takes a feed the channel has no format for, and one hour on top', async () => {
    const { choose, findFirst } = setup();
    await expect(
      choose({ telegramAdProductId: null, feedDurationHours: 72 }),
    ).resolves.toEqual({
      telegramAdProductId: null,
      topDurationMinutesSnapshot: 60,
      feedDurationHoursSnapshot: 72,
      deleteAfterHoursSnapshot: 72,
      isPermanentSnapshot: false,
    });
    expect(findFirst).not.toHaveBeenCalled();
    await expect(
      setup().choose({
        telegramAdProductId: null,
        isPermanent: true,
        topDurationMinutes: 180,
      }),
    ).resolves.toMatchObject({
      topDurationMinutesSnapshot: 180,
      feedDurationHoursSnapshot: null,
      isPermanentSnapshot: true,
    });
  });

  it.each([
    [{ feedDurationHours: 72 }, { feedDurationHoursSnapshot: 72 }],
    [{ topDurationMinutes: 120 }, { topDurationMinutesSnapshot: 120 }],
    [
      { isPermanent: true },
      { feedDurationHoursSnapshot: null, isPermanentSnapshot: true },
    ],
  ])(
    'changes a deal that has no format of the channel: %j',
    async (dto, expected) => {
      await expect(
        setup({
          telegramAdProductId: null,
          feedDurationHoursSnapshot: 48,
          deleteAfterHoursSnapshot: 48,
          isPermanentSnapshot: false,
        }).choose(dto),
      ).resolves.toMatchObject(expected);
    },
  );

  it.each([
    [{ feedDurationHours: 48 }],
    [{ feedDurationHours: 48, topDurationMinutes: 60, isPermanent: false }],
  ])(
    'is not an edit when a deal without a format keeps its terms: %j',
    async (dto) => {
      await expect(
        setup({
          telegramAdProductId: null,
          feedDurationHoursSnapshot: 48,
          deleteAfterHoursSnapshot: 48,
          isPermanentSnapshot: false,
          status: 'PUBLISHED',
        }).choose(dto),
      ).resolves.toBeUndefined();
    },
  );

  it.each<[string, Partial<TelegramAdSalePlacement>]>([
    ['published', { publishedAt: new Date() }],
    ['linked to a published post', { telegramPostId: 'post' }],
    ['completed', { status: 'COMPLETED' }],
    ['cancelled', { status: 'CANCELLED' }],
  ])('refuses an ad that is %s', async (_case, data) => {
    await expect(
      setup(data).choose({ topDurationMinutes: 120 }),
    ).rejects.toThrow('before the ad is published');
  });
});

it.each([
  [48, false, 48],
  [48, true, null],
  [36, false, null],
  [null, false, null],
])(
  'removes a post after %s hours (permanent: %s) as %s',
  (deleteAfterHours, isPermanent, expected) => {
    expect(managedPostDeleteAfterHours({ deleteAfterHours, isPermanent })).toBe(
      expected,
    );
  },
);
