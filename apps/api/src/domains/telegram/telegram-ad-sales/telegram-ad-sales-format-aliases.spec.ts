import {
  currentAdSalesProduct,
  currentAdSalesProductKeys,
  currentAdSalesProductName,
  soldAdSalesFormatName,
  soldAdSalesProduct,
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

  it('sells 1/48 with a second hour on top only when it is chosen', () => {
    const product = {
      name: '1/48',
      topDurationMinutes: 60,
      deleteAfterHours: 48,
      defaultFixedPrice: '500',
    };
    expect(soldAdSalesProduct(product)).toBe(product);
    expect(soldAdSalesProduct(product, 60)).toBe(product);
    expect(soldAdSalesProduct(product, 120)).toEqual({
      ...product,
      topDurationMinutes: 120,
    });
  });

  it.each(['1/24', '1/72', 'Weekend', null])(
    'refuses a second hour for %s',
    (name) => {
      expect(() =>
        soldAdSalesProduct(
          name === null ? null : { name, topDurationMinutes: 60 },
          120,
        ),
      ).toThrow('not sold with that time on top');
    },
  );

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
