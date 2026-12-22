import { Prisma } from '@prisma/client';
import { primaryEquivalent } from './money-math';

describe('primaryEquivalent', () => {
  it('multiplies in Decimal: 0.1 × 0.2 is exactly 0.02', () => {
    expect(primaryEquivalent(0.1, 0.2).toString()).toBe('0.02');
  });

  it('accepts stored Decimals and keeps digits beyond double precision', () => {
    const amount = new Prisma.Decimal('1234567890.123456789');
    expect(primaryEquivalent(amount, new Prisma.Decimal('1')).toFixed()).toBe(
      '1234567890.123456789',
    );
  });
});
