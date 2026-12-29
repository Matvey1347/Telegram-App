import { readFileSync } from 'fs';
import { join } from 'path';
import {
  GENERATED_INVESTMENT_TEXT,
  isSystemDescription,
} from './system-description';

const migration = readFileSync(
  join(
    __dirname,
    '../../../../prisma/migrations/20261225130000_investment_generated_description/migration.sql',
  ),
  'utf8',
);
const backfillPattern = migration.match(/t\.description ~ '([^']+)'/)?.[1];

// What the migration sets on a row that existed before the column: no note and the server's text.
const migrated = (description: string | null, notes: string | null = null) => ({
  description,
  date: new Date('2026-09-11T10:00:00.000Z'),
  createdAt: new Date('2026-09-12T10:00:00.000Z'),
  member: { user: { name: 'Ann' } },
  mutualPromotionParticipant: null,
  memberCompensationSettlement: null,
  investment: {
    notes,
    descriptionGenerated:
      notes === null &&
      new RegExp(backfillPattern ?? '').test(description ?? ''),
  },
});

describe('investment description backfill', () => {
  it('uses the same rule in the migration and in the classifier', () => {
    expect(backfillPattern).toBeDefined();
    expect(GENERATED_INVESTMENT_TEXT.source).toBe(backfillPattern);
  });

  it('keeps recognizing an investment written before a rename', () => {
    const item = migrated('Investment from Анна');
    expect(item.investment.descriptionGenerated).toBe(true);
    expect(isSystemDescription(item)).toBe(true);
  });

  it('keeps recognizing a reinvestment written before a rename', () => {
    expect(isSystemDescription(migrated('Reinvestment withdrawn by Anna'))).toBe(true);
  });

  it.each([
    ['a manual note with the same words', 'Investment from Mary', 'Investment from Mary'],
    ['a text of the user', 'Bonus', null],
    ['an operation without a description', null, null],
  ])('does not mark %s', (_, description, notes) => {
    const item = migrated(description, notes);
    expect(item.investment.descriptionGenerated).toBe(false);
    expect(isSystemDescription(item)).toBe(false);
  });
});
