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

const terms = (topDurationMinutesSnapshot: number) => ({
  telegramAdProductId: 'format-48',
  topDurationMinutesSnapshot,
  feedDurationHoursSnapshot: 48,
  deleteAfterHoursSnapshot: 48,
  isPermanentSnapshot: false,
});

describe('chosenPlacementFormat', () => {
  it('switches between 1/48 and 2/48 without leaving the channel format', async () => {
    await expect(
      setup().choose({ topDurationMinutes: 120 }),
    ).resolves.toEqual(terms(120));
    await expect(
      setup({ topDurationMinutesSnapshot: 120 }).choose({
        telegramAdProductId: 'format-48',
        topDurationMinutes: 60,
      }),
    ).resolves.toEqual(terms(60));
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
  ])('is not an edit when nothing differs: %j', async (dto) => {
    const { choose, findFirst } = setup({ status: 'PUBLISHED' });
    await expect(choose(dto)).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("finds the deal's own format when it is off sale, but no other one", async () => {
    const own = setup();
    await own.choose({ topDurationMinutes: 120 });
    expect(own.findFirst.mock.calls).toEqual([
      [{ where: expect.not.objectContaining({ isActive: true }) as object }],
    ]);
    const other = setup({}, null);
    await expect(
      other.choose({ telegramAdProductId: 'format-72' }),
    ).rejects.toThrow('not found');
    expect(other.findFirst.mock.calls).toEqual([
      [{ where: expect.objectContaining({ isActive: true }) as object }],
    ]);
  });

  it('refuses two hours for another format or for no format', async () => {
    await expect(
      setup({}, { ...product48, name: '1/72' }).choose({
        topDurationMinutes: 120,
      }),
    ).rejects.toThrow('not sold with that time');
    await expect(
      setup().choose({ telegramAdProductId: null, topDurationMinutes: 120 }),
    ).rejects.toThrow('not sold with that time');
  });

  it.each<[string, Partial<TelegramAdSalePlacement>]>([
    ['published', { publishedAt: new Date() }],
    ['linked to a published post', { telegramPostId: 'post' }],
    ['completed', { status: 'COMPLETED' }],
    ['cancelled', { status: 'CANCELLED' }],
  ])('refuses an ad that is %s', async (_case, data) => {
    await expect(setup(data).choose({ topDurationMinutes: 120 })).rejects.toThrow(
      'before the ad is published',
    );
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
