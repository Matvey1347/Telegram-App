import { FinanceRegularPaymentConfirmationService } from '@consumer-finance/api/obligations/regular-payments/finance-regular-payment-confirmation.service';
import { FinanceRegularPaymentService } from '@consumer-finance/api/obligations/regular-payments/finance-regular-payment.service';

describe('regular payment writes during an import', () => {
  it('rejects create, update and status changes before reading payment data', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: false }]),
      financeProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      financeRecurringPayment: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = { $transaction: jest.fn((action) => action(tx)) };
    const service = new FinanceRegularPaymentService(prisma as never, {} as never);
    const conflict = expect.objectContaining({
      status: 409, response: expect.objectContaining({ code: 'FINANCE_IMPORT_IN_PROGRESS' }),
    });
    await expect(service.create('profile', {} as never)).rejects.toEqual(conflict);
    await expect(service.update('profile', 'payment', {} as never)).rejects.toEqual(conflict);
    await expect(service.changeStatus('profile', 'payment', 'PAUSED')).rejects.toEqual(conflict);
    expect(tx.financeProfile.findUnique).not.toHaveBeenCalled();
    expect(tx.financeRecurringPayment.findFirst).not.toHaveBeenCalled();
  });

  it('rejects confirmation and future amount updates before reading or writing payment data', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: false }]),
      financeRecurringPayment: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const date = '2030-01-01T00:00:00.000Z';
    const prisma = {
      $transaction: jest.fn((action) => action(tx)),
      financeRecurringPayment: { findFirst: jest.fn().mockResolvedValue({
        status: 'ACTIVE', version: 1, currency: 'USD', accountId: 'account', nextOccurrenceAt: new Date(date),
      }) },
      financeAccount: { findFirst: jest.fn().mockResolvedValue({ currency: 'USD' }) },
    };
    const ledger = {
      profileContext: jest.fn().mockResolvedValue({ id: 'profile' }),
      prepareTransactionRateSource: jest.fn().mockResolvedValue({}),
    };
    const service = new FinanceRegularPaymentConfirmationService(prisma as never, ledger as never, {} as never);
    const conflict = expect.objectContaining({
      status: 409, response: expect.objectContaining({ code: 'FINANCE_IMPORT_IN_PROGRESS' }),
    });
    await expect(service.confirm('profile', 'payment', { expectedOccurrenceAt: date, expectedVersion: 1 })).rejects.toEqual(conflict);
    await expect(service.applyFutureAmount('profile', 'payment', 'occurrence', { expectedVersion: 1 })).rejects.toEqual(conflict);
    expect(tx.financeRecurringPayment.findFirst).not.toHaveBeenCalled();
  });
});
