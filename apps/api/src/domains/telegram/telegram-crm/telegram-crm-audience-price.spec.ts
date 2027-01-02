import {
  classifyAudiencePrice,
  pricesFromOffer,
  resolveConflictingAudience,
} from './telegram-crm-audience-price';

describe('classifyAudiencePrice', () => {
  it('chooses the closest price for a complete comparable offer', () => {
    expect(
      classifyAudiencePrice([{ offered: 985, internal: 1000, external: 1800 }]),
    ).toBe('внут');
  });
  it('leaves a tie or an unrelated price unclassified', () => {
    expect(
      classifyAudiencePrice([
        { offered: 1500, internal: 1000, external: 2000 },
      ]),
    ).toBeNull();
    expect(
      classifyAudiencePrice([
        { offered: 9000, internal: 1000, external: 2000 },
      ]),
    ).toBeNull();
    expect(classifyAudiencePrice([])).toBeNull();
  });
  it('uses only explicitly priced channel lines in an advertising offer', () => {
    expect(
      pricesFromOffer(
        'Мої канали:\nФрейдзона — 260грн\nМентор — 120 грн\nЗнижка 10%',
        [
          { title: 'Фрейдзона', internal: 250, external: 400, currency: 'UAH' },
          { title: 'Ментор', internal: 110, external: 200, currency: 'UAH' },
        ],
      ),
    ).toEqual([
      { offered: 260, internal: 250, external: 400 },
      { offered: 120, internal: 110, external: 200 },
    ]);
  });
  it('ignores unclear price lines and currencies', () => {
    expect(
      pricesFromOffer('Ментор — 120 грн замість 200 грн', [
        { title: 'Ментор', internal: 110, external: 200, currency: 'UAH' },
      ]),
    ).toEqual([]);
  });
  it('does not confuse a missing-price channel with a shorter matching title', () => {
    expect(
      pricesFromOffer(
        'Ментор PRO — 120 грн',
        [{ title: 'Ментор', internal: 110, external: 200, currency: 'UAH' }],
        false,
        ['Ментор', 'Ментор PRO'],
      ),
    ).toEqual([]);
  });
  it('compares a package explicitly covering all channels', () => {
    expect(
      pricesFromOffer('Реклама у всіх каналах — 985 грн', [
        { title: 'Перший', internal: 400, external: 800, currency: 'UAH' },
        { title: 'Другий', internal: 600, external: 1000, currency: 'UAH' },
      ]),
    ).toEqual([{ offered: 985, internal: 1000, external: 1800 }]);
  });
  it('resolves an existing conflict by price and otherwise by assignment time', () => {
    const internalAt = new Date('2026-01-01T10:00:00Z');
    const externalAt = new Date('2026-01-02T10:00:00Z');
    expect(resolveConflictingAudience('внут', internalAt, externalAt)).toBe(
      'внут',
    );
    expect(resolveConflictingAudience(null, internalAt, externalAt)).toBe(
      'внеш',
    );
    expect(resolveConflictingAudience(null, internalAt, internalAt)).toBe(
      'внут',
    );
  });
});
