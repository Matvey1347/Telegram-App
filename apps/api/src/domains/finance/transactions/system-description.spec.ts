import { isSystemDescription } from './system-description';

const createdAt = new Date('2026-12-24T10:15:30.200Z');
const row = (description: string | null, more = {}) => ({
  description,
  date: new Date('2026-12-24T00:00:00.000Z'),
  createdAt,
  member: { user: { name: 'Mary' } },
  mutualPromotionParticipant: null,
  investment: null,
  memberCompensationSettlement: null,
  ...more,
});
const now = { date: new Date('2026-12-24T10:15:30.150Z') };
const promotion = {
  mutualPromotionParticipantId: 'participant',
  mutualPromotionParticipant: {
    folderId: 'folder',
    folder: { title: 'Autumn' },
  },
};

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
    ['a mutual promotion', row('Mutual promotion: Autumn', promotion)],
  ])('recognizes %s', (_, item) => {
    expect(isSystemDescription(item)).toBe(true);
  });

  // The server marks what it wrote, so a later rename of the member keeps the row recognized.
  it.each([
    [
      'an investment written before a rename',
      row('Investment from Anna', {
        investment: { notes: null, descriptionGenerated: true },
      }),
    ],
    [
      'a reinvestment written before a rename',
      row('Reinvestment withdrawn by Anna', {
        investment: { notes: null, descriptionGenerated: true },
      }),
    ],
  ])('recognizes %s after the member is renamed', (_, item) => {
    expect(isSystemDescription(item)).toBe(true);
  });

  it('leaves a typed text of a marked investment as written once a note is kept', () => {
    expect(
      isSystemDescription(
        row('Investment from Anna', {
          investment: { notes: 'Investment from Anna', descriptionGenerated: true },
        }),
      ),
    ).toBe(false);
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
      'an edited mutual promotion',
      row('Mutual promotion: My custom note', promotion),
    ],
    [
      'a mutual promotion with a longer text',
      row('Mutual promotion: Autumn, paid in cash', promotion),
    ],
    [
      'an edited reinvestment',
      row('Reinvestment withdrawn by Mary for rent', {
        investment: { notes: null },
      }),
    ],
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
