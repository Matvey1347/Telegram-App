import {
  currentAdSalesProduct,
  currentAdSalesProductKeys,
  currentAdSalesProductName,
  soldAdSalesFormatName,
  soldAdSalesTerms,
} from './telegram-ad-sales-format-aliases';

describe('ad sales format aliases', () => {
  it('reads only the two old names as the current ones', () => {
    expect(
      ['2/48', ' 3/72 ', '1/24', 'No auto-delete', '2/481'].map(
        currentAdSalesProductName,
      ),
    ).toEqual(['1/48', '1/72', '1/24', 'No auto-delete', '2/481']);
  });

  it('gives an old format one hour on top and leaves its price alone', () => {
    const product = {
      name: '3/72',
      topDurationMinutes: 180,
      deleteAfterHours: 72,
      defaultFixedPrice: '500',
    };
    expect(currentAdSalesProduct(product)).toEqual({
      ...product,
      name: '1/72',
      topDurationMinutes: 60,
    });
  });

  it('keeps 1/48 and 1/72 at one hour and custom formats at their own', () => {
    const top = (name: string) =>
      currentAdSalesProduct({ name, topDurationMinutes: 180 })
        .topDurationMinutes;
    expect(['1/48', ' 1/72 ', '1/24', 'Weekend'].map(top)).toEqual([
      60, 60, 180, 180,
    ]);
  });

  it.each([
    ['1/48', 120, 48, false, '2/48'],
    ['1/72', 180, 72, false, '3/72'],
    ['2/48', 60, 48, false, '1/48'],
    ['1/48', null, 48, false, '1/48'],
    ['1/48', 60, 48, true, 'No auto-delete'],
    // Two formats with the same hours differ by name and price.
    ['Weekend', 120, 48, false, 'Weekend'],
    ['Weekend VIP', 120, 48, false, 'Weekend VIP'],
    ['1/24', 120, 48, false, '1/24'],
    ['No auto-delete', 60, null, true, 'No auto-delete'],
    ['Forever', 60, 48, true, 'Forever'],
    [null, 120, 48, false, '2/48'],
    [null, 30, 24, false, '30m/24'],
    [null, 60, null, true, 'No auto-delete'],
    [null, 60, 48, true, 'No auto-delete'],
    [null, null, null, false, null],
  ])(
    'names a deal in %s sold with %s min / %s h, permanent %s, as %s',
    (name, top, feed, permanent, expected) => {
      expect(
        soldAdSalesFormatName(
          {
            topDurationMinutesSnapshot: top,
            feedDurationHoursSnapshot: feed,
            isPermanentSnapshot: permanent,
          },
          name,
        ),
      ).toBe(expected);
    },
  );

  const format48 = {
    topDurationMinutes: 60,
    feedDurationHours: 48,
    deleteAfterHours: 48,
    isPermanent: false,
  };
  const sold = (
    top: number | null,
    feed: number | null,
    permanent = false,
  ) => ({
    topDurationMinutesSnapshot: top,
    feedDurationHoursSnapshot: feed,
    deleteAfterHoursSnapshot: feed,
    isPermanentSnapshot: permanent,
  });

  it.each([
    [{}, 60],
    [{ topDurationMinutes: 60 }, 60],
    [{ topDurationMinutes: 120 }, 120],
    [{ topDurationMinutes: 180 }, 180],
    [{ topDurationMinutes: 45 }, 45],
    // The feed is the format's own: a sale cannot rename it.
    [
      { topDurationMinutes: 120, feedDurationHours: 24, isPermanent: true },
      120,
    ],
  ])(
    "sells a channel's 1/48 asked with %j as %s minutes on top",
    (choice, top) => {
      expect(soldAdSalesTerms(format48, choice)).toEqual(sold(top, 48));
    },
  );

  it('keeps the time on top of a custom format unless the sale names another', () => {
    const weekend = { ...format48, topDurationMinutes: 120 };
    expect(soldAdSalesTerms(weekend, {})).toEqual(sold(120, 48));
    expect(soldAdSalesTerms(weekend, { topDurationMinutes: 60 })).toEqual(
      sold(60, 48),
    );
  });

  it.each([
    [{ feedDurationHours: 48 }, sold(60, 48)],
    [{ feedDurationHours: 24, topDurationMinutes: 180 }, sold(180, 24)],
    [{ isPermanent: true }, sold(60, null, true)],
    [
      { isPermanent: true, feedDurationHours: 48, topDurationMinutes: 120 },
      sold(120, null, true),
    ],
    [{ topDurationMinutes: 120 }, sold(120, null)],
    [{}, sold(null, null)],
  ])('sells in a channel without such a format: %j', (choice, expected) => {
    expect(soldAdSalesTerms(null, choice)).toEqual(expected);
  });

  it('does not touch a partial update without a name', () => {
    const patch = { topDurationMinutes: 90 };
    expect(currentAdSalesProduct(patch)).toBe(patch);
  });

  it('renames keys and keeps a value already stored under the new name', () => {
    expect(
      currentAdSalesProductKeys(
        { '1/48': 'new', '2/48': 'old', '3/72': '700' },
        new Set(),
      ),
    ).toEqual({ '1/48': 'new', '1/72': '700' });
  });

  it('leaves the key of a format that is a product of its own', () => {
    expect(
      currentAdSalesProductKeys(
        { '2/48': '100', '3/72': '700' },
        new Set(['2/48']),
      ),
    ).toEqual({ '2/48': '100', '1/72': '700' });
  });
});
