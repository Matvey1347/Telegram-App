import { transactionDateFilter } from './transaction-date-filter';

describe('Finance cash ledger calendar filters', () => {
  it.each([
    ['2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z', 23],
    ['2026-10-25', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z', 25],
    ['2026-12-03', '2026-12-02T23:00:00.000Z', '2026-12-03T23:00:00.000Z', 24],
  ])(
    'resolves %s to a %d-hour Warsaw calendar day',
    (day, start, end, hours) => {
      const filter = transactionDateFilter(day, day, 'Europe/Warsaw');
      expect(filter).toEqual({ gte: new Date(start), lt: new Date(end) });
      expect((Date.parse(end) - Date.parse(start)) / 3_600_000).toBe(hours);
    },
  );

  it('preserves explicit UTC or offset instants (does not reinterpret their date)', () => {
    expect(
      transactionDateFilter(
        '2026-12-03T11:15:00+01:00',
        '2026-12-03T12:00:00Z',
        'Europe/Warsaw',
      ),
    ).toEqual({
      gte: new Date('2026-12-03T10:15:00Z'),
      lte: new Date('2026-12-03T12:00:00Z'),
    });
  });
});
