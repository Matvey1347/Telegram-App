import { isSystemDescription } from './system-description';

const createdAt = new Date('2026-12-24T10:15:30.200Z');
const row = (description: string | null, more = {}) => ({
  description,
  date: new Date('2026-12-24T00:00:00.000Z'),
  createdAt,
  mutualPromotionParticipantId: null,
  investment: null,
  memberCompensationSettlement: null,
  ...more,
});
const now = { date: new Date('2026-12-24T10:15:30.150Z') };

describe('isSystemDescription', () => {
  it.each([
    [
      'an opening investment',
      row('Opening investment', {
        ...now,
        investment: { notes: 'Opening investment' },
      }),
    ],
    [
      'an investment without a note',
      row('Investment from Mary', { investment: { notes: null } }),
    ],
    [
      'a withdrawn reinvestment',
      row('Reinvestment withdrawn by Mary', { investment: { notes: null } }),
    ],
    [
      'a paid commission',
      row('Sales commission paid to Mary', {
        memberCompensationSettlement: { notes: null },
      }),
    ],
    [
      'a mutual promotion',
      row('Mutual promotion: Autumn', {
        mutualPromotionParticipantId: 'participant',
      }),
    ],
  ])('recognizes %s', (_, item) => {
    expect(isSystemDescription(item)).toBe(true);
  });

  // A manual contribution copies its description to the investment, and its date has no time.
  it.each([
    [
      'a manual opening investment',
      row('Opening investment', {
        investment: { notes: 'Opening investment' },
      }),
    ],
    ['a manual operation of any category', row('Opening investment', now)],
    [
      'a manual investment',
      row('Investment from Mary', {
        investment: { notes: 'Investment from Mary' },
      }),
    ],
    ['a manual salary', row('Sales commission paid to Mary')],
    [
      'a commission with a note',
      row('Sales commission paid to Mary', {
        memberCompensationSettlement: {
          notes: 'Sales commission paid to Mary',
        },
      }),
    ],
    ['a manual expense', row('Mutual promotion: Autumn')],
    [
      'another text of an investment',
      row('Bonus', { investment: { notes: null } }),
    ],
    [
      'an operation without a description',
      row(null, { investment: { notes: null } }),
    ],
  ])('leaves %s as written', (_, item) => {
    expect(isSystemDescription(item)).toBe(false);
  });
});
