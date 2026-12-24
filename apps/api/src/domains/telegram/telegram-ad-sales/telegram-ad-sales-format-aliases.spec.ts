import {
  currentAdSalesProduct,
  currentAdSalesProductKeys,
  currentAdSalesProductName,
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
