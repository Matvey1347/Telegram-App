import { BadRequestException } from '@nestjs/common';
import { validateFinanceImportDocument } from '@consumer-finance/api/portability/finance-import-validator';

const firstPaymentAt = '2026-09-10T12:00:00.000Z';
const finalPaymentAt = '2026-09-09T12:00:00.000Z';

function document() {
  const firstPayment = {
    ref: 'first-payment',
    accountRef: 'repayment',
    type: 'EXPENSE',
    purpose: 'DEBT_REPAYMENT',
    amount: '300',
    economicAmount: '0',
    occurredAt: firstPaymentAt,
  };
  return {
    format: 'telegram-system.consumer-finance',
    version: 2,
    mode: 'ADD',
    data: {
      accounts: [
        { ref: 'principal', name: 'Cash', currency: 'USD', type: 'CASH' },
        { ref: 'repayment', name: 'Card', currency: 'USD', type: 'CARD' },
      ],
      transactions: [
        {
          ...firstPayment,
          ref: 'borrowed-funds',
          accountRef: 'principal',
          type: 'INCOME',
          purpose: 'PASS_THROUGH',
          amount: '1000',
        },
        firstPayment,
        {
          ...firstPayment,
          ref: 'last-payment',
          amount: '750',
          occurredAt: finalPaymentAt,
        },
      ],
      debts: [
        {
          ref: 'principal-debt',
          accountRef: 'principal',
          originTransactionRef: 'borrowed-funds',
          settlementTransactionRef: 'last-payment',
          name: 'Car repair loan',
          emoji: '🚗',
          direction: 'I_OWE',
          status: 'SETTLED',
          amount: '0',
          dueAt: '2026-09-20T12:00:00.000Z',
          scheduleTimezone: 'Europe/Kyiv',
          settledAt: finalPaymentAt,
          version: 3,
        },
      ],
      // Import order and wall-clock order do not determine the balance chain.
      debtSettlementHistory: [
        {
          ref: 'receipt-last',
          debtRef: 'principal-debt',
          transactionRef: 'last-payment',
          amount: '750',
          currency: 'USD',
          balanceBefore: '700',
          balanceAfter: '0',
          occurredAt: finalPaymentAt,
          createdAt: finalPaymentAt,
          valuation: {
            amountInDefaultCurrency: '750',
            exchangeRateToDefault: '1',
            valuationCurrency: 'USD',
            amountInValuationCurrency: '750',
            economicAmountInValuationCurrency: '0',
            exchangeRateToValuation: '1',
            valuationRateAt: finalPaymentAt,
          },
        },
        {
          ref: 'receipt-first',
          debtRef: 'principal-debt',
          transactionRef: 'first-payment',
          amount: '300',
          currency: 'USD',
          balanceBefore: '1000',
          balanceAfter: '700',
          occurredAt: firstPaymentAt,
          createdAt: firstPaymentAt,
        },
      ],
    },
  };
}

function expectPath(value: unknown, path: string) {
  try {
    validateFinanceImportDocument(value);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      path,
    });
    return;
  }
  throw new Error('Expected validation to fail');
}

describe('finance import v2 debt settlement history', () => {
  function documentWithGrowth() {
    const input = document();
    const { data } = input;
    Object.assign(data.debts[0], {
      direction: 'OWED_TO_ME',
      originTransactionRef: null,
      version: 5,
    });
    for (const payment of data.transactions.slice(1)) {
      payment.type = 'INCOME';
      payment.purpose = 'REIMBURSEMENT';
    }
    Object.assign(data.transactions[0], {
      type: 'EXPENSE',
      purpose: 'ORDINARY',
      amount: '220',
      economicAmount: '20',
    });
    Object.assign(data.debtSettlementHistory[0], {
      debtVersion: 5,
      balanceBefore: '900',
      amount: '950',
    });
    data.transactions[2].amount = '950';
    delete data.debtSettlementHistory[0].valuation;
    const growth = {
      ref: 'growth',
      debtRef: 'principal-debt',
      transactionRef: 'borrowed-funds',
      amount: '200',
      createdAt: finalPaymentAt,
      debtVersion: 4,
    };
    return {
      input: { ...input, data: { ...data, debtGrowths: [growth] } },
      growth,
    };
  }

  it('accepts growth between a legacy receipt and a backdated versioned receipt', () => {
    const { input } = documentWithGrowth();
    expect(validateFinanceImportDocument(input)).toBe(input);
  });

  it('counts growth after the last receipt in the open balance', () => {
    const { input } = documentWithGrowth();
    input.data.transactions.pop();
    input.data.debtSettlementHistory.shift();
    Object.assign(input.data.debts[0], {
      status: 'OPEN',
      amount: '900',
      settlementTransactionRef: null,
      settledAt: null,
    });
    expect(validateFinanceImportDocument(input)).toBe(input);
    input.data.debts[0].amount = '700';
    expectPath(input, 'data.debts[0].amount');
  });

  it('rejects a growth whose amount cannot explain the next receipt', () => {
    const { input, growth } = documentWithGrowth();
    growth.amount = '100';
    expectPath(input, 'data.debtSettlementHistory[0].balanceBefore');
  });

  it('rejects a shared version for growth and settlement on the same debt', () => {
    const { input, growth } = documentWithGrowth();
    growth.debtVersion = 5;
    expectPath(input, 'data.debtSettlementHistory[0].debtVersion');
  });

  function documentWithReversal() {
    const { input, growth } = documentWithGrowth();
    const { data } = input;
    Object.assign(data.debts[0], {
      status: 'OPEN',
      amount: '500',
      settlementTransactionRef: null,
      settledAt: null,
      version: 6,
    });
    data.transactions[2].amount = '200';
    Object.assign(data.debtSettlementHistory[0], {
      amount: '200',
      balanceAfter: '700',
    });
    const reversed = {
      ...growth,
      transactionRef: null,
      reversedDebtVersion: 6,
    };
    return {
      input: { ...input, data: { ...data, debtGrowths: [reversed] } },
      reversed,
    };
  }

  it('requires a recorded receipt between growth and reversal', () => {
    const { input } = documentWithReversal();
    expect(validateFinanceImportDocument(input)).toBe(input);
    input.data.transactions.pop();
    input.data.debtSettlementHistory.shift();
    input.data.debts[0].amount = '700';
    expectPath(input, 'data.debtGrowths[0]');
  });

  it('rejects a reversal that uses up the unpaid principal', () => {
    const { input } = documentWithReversal();
    input.data.transactions[2].amount = '700';
    Object.assign(input.data.debtSettlementHistory[0], {
      amount: '700',
      balanceAfter: '200',
    });
    expectPath(input, 'data.debtGrowths[0]');
  });

  it.each([
    { transactionRef: 'borrowed-funds' },
    { debtVersion: undefined },
    { reversedDebtVersion: 4 },
  ])('rejects contradictory reversal fields %o', (change) => {
    const { input, reversed } = documentWithReversal();
    Object.assign(reversed, change);
    expectPath(input, 'data.debtGrowths[0].reversedDebtVersion');
  });

  it('requires a transaction link for a growth without a reversal', () => {
    const { input, reversed } = documentWithReversal();
    delete (reversed as { reversedDebtVersion?: number }).reversedDebtVersion;
    expectPath(input, 'data.debtGrowths[0].transactionRef');
  });

  it('rejects duplicate reversal versions for one debt', () => {
    const { input, reversed } = documentWithReversal();
    input.data.debtGrowths.push({
      ...reversed,
      ref: 'other',
      debtVersion: 3,
      amount: '100',
    });
    Object.assign(input.data.debtSettlementHistory[0], {
      balanceBefore: '1000',
      balanceAfter: '800',
    });
    expectPath(input, 'data.debtGrowths[1].debtVersion');
  });

  it.each(['ADD', 'REPLACE'])(
    'accepts a backdated final overpayment on another account in %s mode',
    (mode) => {
      const input = document();
      input.mode = mode;
      expect(validateFinanceImportDocument(input)).toBe(input);
    },
  );

  it('accepts an open receivable with a partial payment and a shared expense as its origin', () => {
    const input = document();
    const [origin, settlement] = input.data.transactions;
    origin.type = 'EXPENSE';
    origin.purpose = 'ORDINARY';
    origin.amount = '1300';
    origin.economicAmount = '300';
    settlement.type = 'INCOME';
    settlement.purpose = 'REIMBURSEMENT';
    input.data.transactions.pop();
    input.data.debtSettlementHistory.shift();
    Object.assign(input.data.debts[0], {
      direction: 'OWED_TO_ME',
      status: 'OPEN',
      amount: '700',
      settlementTransactionRef: null,
      settledAt: null,
      version: 2,
    });
    expect(validateFinanceImportDocument(input)).toBe(input);
  });

  it('accepts legacy zero-balance final settlements without inventing receipts', () => {
    const input = document();
    input.data.debtSettlementHistory = [];
    expect(validateFinanceImportDocument(input)).toBe(input);
  });

  it('does not silently drop settlement history from a v1 document', () => {
    const input = document();
    input.version = 1;
    expectPath(input, 'data.debtSettlementHistory');
  });

  it.each([
    ['debtRef', 'missing-debt'],
    ['transactionRef', 'missing-transaction'],
    ['transactionRef', 'borrowed-funds'],
    ['amount', '749'],
    ['currency', 'EUR'],
    ['occurredAt', firstPaymentAt],
    ['balanceAfter', '0.01'],
    ['balanceBefore', '700.0000000000000000000000000000001'],
  ] as const)('rejects invalid receipt field %s = %s', (field, value) => {
    const input = document();
    input.data.debtSettlementHistory[0][field] = value;
    expectPath(
      input,
      `data.debtSettlementHistory[0].${field === 'amount' || field === 'occurredAt' ? 'transactionRef' : field}`,
    );
  });

  it('rejects a gap in history even if each payment has the right cash amount', () => {
    const input = document();
    input.data.debtSettlementHistory[0].balanceBefore = '650';
    expectPath(input, 'data.debtSettlementHistory[0].balanceBefore');
  });

  it('rejects a mismatch between the final settlement receipt and the debt link', () => {
    const input = document();
    input.data.debts[0].settlementTransactionRef = 'first-payment';
    expectPath(input, 'data.debts[0].settlementTransactionRef');
  });

  it('rejects reusing a transaction for multiple receipts', () => {
    const input = document();
    input.data.debtSettlementHistory[0].transactionRef = 'first-payment';
    input.data.debtSettlementHistory[0].occurredAt = firstPaymentAt;
    input.data.debtSettlementHistory[0].amount = '300';
    input.data.debtSettlementHistory[0].balanceBefore = '300';
    delete input.data.debtSettlementHistory[0].valuation;
    expectPath(input, 'data.debtSettlementHistory[1].transactionRef');
  });

  it('rejects a payment on a different-currency account even with matching receipt and debt currency', () => {
    const input = document();
    input.data.accounts[1].currency = 'EUR';
    expectPath(input, 'data.debtSettlementHistory[0].currency');
  });

  it('rejects a settlement that contributes to economic valuation', () => {
    const input = document();
    input.data.debtSettlementHistory[0].valuation!.economicAmountInValuationCurrency =
      '1';
    expectPath(
      input,
      'data.debtSettlementHistory[0].valuation.economicAmountInValuationCurrency',
    );
  });

  it.each([
    ['amountInDefaultCurrency', '751', 'amountInDefaultCurrency'],
    ['exchangeRateToDefault', '2', 'amountInDefaultCurrency'],
    ['valuationCurrency', 'EUR', 'valuationCurrency'],
    ['valuationCurrency', null, 'valuationCurrency'],
    ['amountInValuationCurrency', '751', 'amountInValuationCurrency'],
    ['amountInValuationCurrency', null, 'amountInValuationCurrency'],
    [
      'economicAmountInValuationCurrency',
      null,
      'economicAmountInValuationCurrency',
    ],
    ['exchangeRateToValuation', '2', 'exchangeRateToValuation'],
    ['exchangeRateToValuation', null, 'exchangeRateToValuation'],
    ['valuationRateAt', null, 'valuationRateAt'],
  ] as const)(
    'rejects an inconsistent or incomplete valuation field %s = %s',
    (field, value, path) => {
      const input = document();
      Object.assign(input.data.debtSettlementHistory[0].valuation!, {
        [field]: value,
      });
      expectPath(input, `data.debtSettlementHistory[0].valuation.${path}`);
    },
  );

  it('accepts a legacy import whose converted amount was rounded to 8 places', () => {
    const input = document();
    for (const account of input.data.accounts) account.currency = 'EUR';
    for (const receipt of input.data.debtSettlementHistory)
      receipt.currency = 'EUR';
    Object.assign(input.data.debtSettlementHistory[0].valuation!, {
      amountInValuationCurrency: '9.25925918',
      exchangeRateToValuation: '0.0123456789012345',
    });

    expect(validateFinanceImportDocument(input)).toBe(input);
  });

  it('matches the ledger multiply precision for high-precision cash', () => {
    const input = document();
    const settlement = input.data.debtSettlementHistory[0];
    settlement.amount = '123456789012345678901.234';
    input.data.transactions[2].amount = settlement.amount;
    Object.assign(settlement.valuation!, {
      amountInDefaultCurrency: '123456789012345678900',
      amountInValuationCurrency: '123456789012345678900',
    });

    expect(validateFinanceImportDocument(input)).toBe(input);
  });

  it('allows only the conversion difference introduced by storing a very fine FX rate', () => {
    const input = document();
    for (const account of input.data.accounts) account.currency = 'EUR';
    for (const receipt of input.data.debtSettlementHistory)
      receipt.currency = 'EUR';
    const settlement = input.data.debtSettlementHistory[0];
    settlement.amount = '1e30';
    input.data.transactions[2].amount = settlement.amount;
    Object.assign(settlement.valuation!, {
      amountInDefaultCurrency: settlement.amount,
      exchangeRateToValuation: '1.234567890123e-18',
      amountInValuationCurrency: '1234567890123.4567',
    });

    expect(validateFinanceImportDocument(input)).toBe(input);

    settlement.valuation!.amountInValuationCurrency = '1234567890124';
    expectPath(
      input,
      'data.debtSettlementHistory[0].valuation.amountInValuationCurrency',
    );
  });

  it('counts settlement history in the shared import record limit', () => {
    const input = document();
    input.data.debtSettlementHistory = Array.from(
      { length: 5_000 },
      (_, index) => ({
        ...input.data.debtSettlementHistory[0],
        ref: `receipt-${index}`,
      }),
    );
    expectPath(input, 'data');
  });
});
