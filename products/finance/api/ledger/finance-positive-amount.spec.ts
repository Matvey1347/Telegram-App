import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { financePositiveAmount } from '@consumer-finance/api/ledger/finance-positive-amount';
import { FinanceDebtService } from '@consumer-finance/api/obligations/debts/finance-debt.service';

describe('financePositiveAmount', () => {
  it.each(['0', '0.00', '-0', '-0.01', 'NaN', 'Infinity', 'abc', ''])(
    'rejects %p as a money amount',
    (value) => {
      expect(() => financePositiveAmount(value, 'Amount must be positive')).toThrow(
        new BadRequestException('Amount must be positive'),
      );
    },
  );

  it('accepts the smallest positive amount and an existing decimal', () => {
    expect(financePositiveAmount('0.000001', 'x').toString()).toBe('0.000001');
    expect(financePositiveAmount(new Prisma.Decimal('12.5'), 'x').toString()).toBe('12.5');
  });

  it('does not record a zero debt, even when no cash moves', async () => {
    // decimal.js reports zero as positive; the old guard let this through.
    const prisma = { financeAccount: { findFirst: jest.fn() }, $transaction: jest.fn() };
    const service = new FinanceDebtService(prisma as never, {} as never, {} as never, {} as never);
    await expect(
      service.create('profile-1', {
        direction: 'OWED_TO_ME',
        name: 'Alex',
        amount: '0',
        accountId: 'account-1',
        recordTransaction: false,
        dueDate: '2026-09-20',
      }),
    ).rejects.toThrow('Debt amount must be positive');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
