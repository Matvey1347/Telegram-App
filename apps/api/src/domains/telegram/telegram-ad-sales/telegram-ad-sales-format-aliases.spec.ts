import {
  currentAdSalesProduct,
  currentAdSalesProductKeys,
  currentAdSalesProductName,
  soldAdSalesFormatName,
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
    [120, 48, '2/48'],
    [180, 72, '3/72'],
    [60, 48, '1/48'],
    [30, 24, '30m/24'],
    [60, null, 'No auto-delete'],
    [null, 48, 'No auto-delete'],
  ])('names a deal sold with %s min / %s h as %s', (top, feed, expected) => {
    expect(
      soldAdSalesFormatName(
        { topDurationMinutesSnapshot: top, feedDurationHoursSnapshot: feed },
        'No auto-delete',
      ),
    ).toBe(expected);
  });

  it('does not touch a partial update without a name', () => {
    const patch = { topDurationMinutes: 90 };
    expect(currentAdSalesProduct(patch)).toBe(patch);
  });

  it('renames keys and keeps a value already stored under the new name', () => {
    expect(
      currentAdSalesProductKeys({
        '1/48': 'new',
        '2/48': 'old',
        '3/72': '700',
      }),
    ).toEqual({ '1/48': 'new', '1/72': '700' });
  });
});
