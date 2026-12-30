import { BadRequestException } from '@nestjs/common';
import {
  consumerFinanceImportExampleV1,
  type ConsumerFinanceImportDocumentV1,
} from '@telegram-system/shared';
import { validateFinanceImportDocument } from '@consumer-finance/api/portability/finance-import-validator';

function completeDocument(): ConsumerFinanceImportDocumentV1 {
  return {
    format: 'telegram-system.consumer-finance',
    version: 1,
    mode: 'ADD',
    settings: {
      displayName: 'Personal finance',
      defaultCurrency: 'UAH',
      timezone: 'Europe/Kyiv',
      locale: 'uk',
    },
    data: {
      accounts: [
        {
          ref: 'cash',
          name: 'Cash',
          type: 'CASH',
          currency: 'UAH',
          openingBalance: '-5',
        },
        { ref: 'card', name: 'Card', type: 'CARD', currency: 'UAH' },
      ],
      categories: [
        { ref: 'food', name: 'Food', type: 'EXPENSE' },
        {
          ref: 'coffee',
          parentRef: 'food',
          name: 'Coffee',
          type: 'EXPENSE',
        },
        { ref: 'salary', name: 'Salary', type: 'INCOME' },
      ],
      transactions: [
        {
          ref: 'coffee-1',
          accountRef: 'cash',
          categoryRef: 'coffee',
          type: 'EXPENSE',
          amount: '85.50',
          occurredAt: '2026-09-08T09:30:00.000Z',
          items: [{ displayName: 'Latte', totalAmount: '85.50' }],
        },
      ],
      transfers: [
        {
          ref: 'cash-to-card',
          fromAccountRef: 'cash',
          toAccountRef: 'card',
          fromAmount: '100',
          toAmount: '100',
          occurredAt: '2026-09-08T10:00:00.000Z',
        },
      ],
      limits: [
        {
          ref: 'food-limit',
          categoryRef: 'food',
          amount: '5000',
          currency: 'UAH',
        },
      ],
      reminders: [
        {
          ref: 'rent-reminder',
          name: 'Rent',
          amount: '10000',
          currency: 'UAH',
          dayOfMonth: 1,
          reminderOffsetMinutes: 60,
          nextOccurrenceAt: '2026-10-01T09:00:00.000Z',
        },
      ],
      debts: [
        {
          ref: 'alex-debt',
          accountRef: 'card',
          direction: 'I_OWE',
          name: 'Alex',
          amount: '300',
          dueAt: '2026-10-03T09:00:00.000Z',
          scheduleTimezone: 'Europe/Kyiv',
        },
      ],
      regularPayments: [
        {
          ref: 'subscription',
          accountRef: 'card',
          categoryRef: 'food',
          name: 'Subscription',
          amount: '200',
          recurrence: 'MONTHLY',
          nextOccurrenceAt: '2026-10-05T09:00:00.000Z',
          scheduleTimezone: 'Europe/Kyiv',
        },
      ],
      savingsGoals: [
        {
          ref: 'reserve',
          name: 'Reserve',
          targetAmount: '10000',
          currency: 'UAH',
        },
      ],
      savingsMovements: [
        {
          ref: 'reserve-allocation',
          accountRef: 'card',
          toGoalRef: 'reserve',
          kind: 'ALLOCATE',
          amount: '100',
          occurredAt: '2026-09-08T11:00:00.000Z',
        },
      ],
      investments: [
        {
          ref: 'company',
          name: 'Company',
          type: 'BUSINESS',
          currency: 'UAH',
          startedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      investmentCashFlows: [
        {
          ref: 'company-contribution',
          investmentRef: 'company',
          accountRef: 'card',
          kind: 'CONTRIBUTION',
          amount: '1000',
          occurredAt: '2026-02-01T00:00:00.000Z',
        },
      ],
      investmentValuations: [
        {
          ref: 'company-value',
          investmentRef: 'company',
          value: '1200',
          valuedAt: '2026-09-01T00:00:00.000Z',
        },
      ],
    },
  };
}

function errorPath(input: unknown) {
  try {
    validateFinanceImportDocument(input);
    throw new Error('Expected validation to fail');
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as { path: string };
  }
}

describe('validateFinanceImportDocument', () => {
  it('accepts one document containing every supported Finance section', () => {
    const document = completeDocument();

    expect(validateFinanceImportDocument(document)).toBe(document);
  });

  it('keeps the canonical full-service import example validator-compatible', () => {
    const document = structuredClone(consumerFinanceImportExampleV1);

    expect(validateFinanceImportDocument(document)).toBe(document);
    expect(
      Object.values(document.data).every(
        (section) => Array.isArray(section) && section.length > 0,
      ),
    ).toBe(true);
  });

  it('accepts necessity defaults for expense categories and regular payments, and rejects it for debts', () => {
    const document = completeDocument();
    document.data.categories![0].necessity = 'DISCRETIONARY';
    document.data.regularPayments![0].necessity = 'REQUIRED';
    expect(validateFinanceImportDocument(document)).toBe(document);

    const invalidDebt = completeDocument();
    Object.assign(invalidDebt.data.debts![0], { necessity: 'REQUIRED' });
    expect(errorPath(invalidDebt).path).toBe('data.debts[0].necessity');
  });

  it('accepts REPLACE as an explicit destructive import mode', () => {
    const document = completeDocument();
    document.mode = 'REPLACE';

    expect(validateFinanceImportDocument(document)).toBe(document);
  });

  it('rejects unknown fields instead of silently losing imported data', () => {
    const document = completeDocument() as ConsumerFinanceImportDocumentV1 & {
      surprise?: boolean;
    };
    document.surprise = true;

    expect(errorPath(document).path).toBe('$.surprise');
  });

  it('rejects invalid optional text and oversized nested item collections', () => {
    const invalidText = completeDocument();
    invalidText.data.transactions![0].description = 42 as never;
    expect(errorPath(invalidText).path).toBe(
      'data.transactions[0].description',
    );

    const tooManyItems = completeDocument();
    tooManyItems.data.transactions![0].items = Array.from(
      { length: 101 },
      (_, index) => ({ displayName: `Item ${index}`, totalAmount: '1' }),
    );
    expect(errorPath(tooManyItems).path).toBe('data.transactions[0].items');
  });

  it('rejects a dangling cross-section reference', () => {
    const document = completeDocument();
    document.data.transactions![0].accountRef = 'missing';

    expect(errorPath(document).path).toBe('data.transactions[0].accountRef');
  });

  it('requires settled debts to link their matching ledger transaction', () => {
    const document = completeDocument();
    document.data.debts![0].status = 'SETTLED';
    document.data.debts![0].settledAt = '2026-09-08T12:00:00.000Z';
    expect(errorPath(document).path).toBe('data.debts[0]');

    document.data.transactions!.push({
      ref: 'debt-settlement',
      accountRef: 'card',
      type: 'EXPENSE',
      amount: '300',
      occurredAt: '2026-09-08T12:00:00.000Z',
    });
    document.data.debts![0].settlementTransactionRef = 'debt-settlement';
    expect(validateFinanceImportDocument(document)).toBe(document);
  });

  it('validates item categories and linked savings transfers', () => {
    const item = completeDocument();
    item.data.transactions![0].items![0].categoryRef = 'salary';
    expect(errorPath(item).path).toBe(
      'data.transactions[0].items[0].categoryRef',
    );

    const linked = completeDocument();
    linked.data.savingsMovements![0].linkedTransferRef = 'cash-to-card';
    linked.data.savingsMovements!.push({
      ...linked.data.savingsMovements![0],
      ref: 'duplicate-transfer-link',
    });
    expect(errorPath(linked).path).toBe('data.savingsMovements');
  });

  it('rejects category and valuation cycles', () => {
    const categoryCycle = completeDocument();
    categoryCycle.data.categories![0].parentRef = 'coffee';
    expect(errorPath(categoryCycle).path).toContain('parentRef');

    const valuationCycle = completeDocument();
    valuationCycle.data.investmentValuations!.push({
      ref: 'company-value-2',
      investmentRef: 'company',
      value: '1300',
      valuedAt: '2026-09-02T00:00:00.000Z',
      correctsRef: 'company-value',
    });
    valuationCycle.data.investmentValuations![0].correctsRef =
      'company-value-2';
    expect(errorPath(valuationCycle).path).toContain('correctsRef');
  });

  it('rejects pre-investment history and correction branching', () => {
    const history = completeDocument();
    history.data.investmentCashFlows![0].occurredAt =
      '2025-12-31T23:59:59.000Z';
    expect(errorPath(history).path).toBe(
      'data.investmentCashFlows[0].occurredAt',
    );

    const branching = completeDocument();
    branching.data.investmentValuations!.push(
      {
        ref: 'correction-1',
        investmentRef: 'company',
        value: '1250',
        valuedAt: '2026-09-02T00:00:00.000Z',
        correctsRef: 'company-value',
      },
      {
        ref: 'correction-2',
        investmentRef: 'company',
        value: '1275',
        valuedAt: '2026-09-03T00:00:00.000Z',
        correctsRef: 'company-value',
      },
    );
    expect(errorPath(branching).path).toBe('data.investmentValuations');
  });

  it('enforces investment closing state and timeline boundaries', () => {
    const closedWithoutDate = completeDocument();
    closedWithoutDate.data.investments![0].status = 'CLOSED';
    expect(errorPath(closedWithoutDate).path).toBe(
      'data.investments[0].closedAt',
    );

    const activeWithDate = completeDocument();
    activeWithDate.data.investments![0].closedAt = '2026-09-02T00:00:00.000Z';
    expect(errorPath(activeWithDate).path).toBe('data.investments[0].closedAt');

    const cashFlowAfterClose = completeDocument();
    cashFlowAfterClose.data.investments![0].status = 'CLOSED';
    cashFlowAfterClose.data.investments![0].closedAt =
      '2026-09-01T12:00:00.000Z';
    cashFlowAfterClose.data.investmentCashFlows![0].occurredAt =
      '2026-09-02T00:00:00.000Z';
    expect(errorPath(cashFlowAfterClose).path).toBe(
      'data.investmentCashFlows[0].occurredAt',
    );

    const valuationAfterClose = completeDocument();
    valuationAfterClose.data.investments![0].status = 'CLOSED';
    valuationAfterClose.data.investments![0].closedAt =
      '2026-09-01T12:00:00.000Z';
    valuationAfterClose.data.investmentValuations![0].valuedAt =
      '2026-09-02T00:00:00.000Z';
    expect(errorPath(valuationAfterClose).path).toBe(
      'data.investmentValuations[0].valuedAt',
    );
  });

  it('accepts custom regular-payment intervals and rejects invalid counts', () => {
    const custom = completeDocument();
    custom.data.regularPayments![0].recurrence = 'DAILY';
    custom.data.regularPayments![0].intervalCount = 90;
    expect(validateFinanceImportDocument(custom)).toEqual(custom);

    const invalid = completeDocument();
    invalid.data.regularPayments![0].intervalCount = 0;
    expect(errorPath(invalid).path).toBe(
      'data.regularPayments[0].intervalCount',
    );
  });

  it('rejects invalid regular-payment calendar anchors', () => {
    const invalid = completeDocument();
    invalid.data.regularPayments![0].anchorDay = 32;
    expect(errorPath(invalid).path).toBe('data.regularPayments[0].anchorDay');
    invalid.data.regularPayments![0].anchorDay = 31;
    invalid.data.regularPayments![0].anchorMonth = 13;
    expect(errorPath(invalid).path).toBe('data.regularPayments[0].anchorMonth');
  });

  it('validates revision versions and bounds revision history', () => {
    const doc = completeDocument();
    const payment = doc.data.regularPayments![0];
    payment.version = 2;
    const revision = {
      version: 1, kind: 'CREATED' as const, name: 'Rent', amount: '100', currency: 'UAH',
      accountId: 'cash', accountName: 'Cash', accountEmoji: null,
      categoryId: null, categoryName: null, categoryKey: null,
      recurrence: 'MONTHLY' as const, intervalCount: 1, anchorDay: 1, anchorMonth: null,
      nextOccurrenceAt: '2026-10-01T09:00:00.000Z', scheduleTimezone: 'UTC', note: null,
      necessity: 'UNSPECIFIED' as const, status: 'ACTIVE' as const, effectiveAt: '2026-01-01T00:00:00.000Z',
    };
    payment.revisions = [revision];
    expect(validateFinanceImportDocument(doc)).toEqual(doc);
    payment.revisions.push({ ...revision });
    expect(errorPath(doc).path).toBe('data.regularPayments[0].revisions[1].version');
    payment.revisions[1].version = 3;
    expect(errorPath(doc).path).toBe('data.regularPayments[0].revisions[1].version');
  });

  it('accepts a historical payment on the account used before the subscription changed', () => {
    const document = completeDocument();
    document.data.transactions!.push({
      ref: 'subscription-history', accountRef: 'cash', recurringPaymentRef: 'subscription',
      type: 'EXPENSE', amount: '190', occurredAt: '2026-09-05T09:00:00.000Z',
    });
    expect(validateFinanceImportDocument(document)).toEqual(document);
  });

  it('validates occurrence metadata and distinguishes early payments', () => {
    const doc = completeDocument();
    const occurrence = {
      scheduledFor: '2026-09-10T09:00:00.000Z', scheduledAmount: '200',
      paidAmount: '190', currency: 'UAH', advancesSchedule: false,
      confirmedAt: '2026-09-05T09:00:00.000Z', futureAmountAppliedAt: null,
    };
    const payment = {
      ref: 'early', accountRef: 'cash', recurringPaymentRef: 'subscription',
      type: 'EXPENSE' as const, amount: '190', occurredAt: '2026-09-05T09:00:00.000Z',
      recurringPaymentOccurrence: occurrence,
    };
    doc.data.transactions!.push(payment, {
      ...payment, ref: 'due', recurringPaymentOccurrence: { ...occurrence, advancesSchedule: true },
    });
    expect(validateFinanceImportDocument(doc)).toEqual(doc);
    doc.data.transactions![1].recurringPaymentOccurrence!.paidAmount = '999';
    expect(errorPath(doc).path).toBe('data.transactions[1].recurringPaymentOccurrence.paidAmount');
    expect(validateFinanceImportDocument(doc, { allowHistoricalAmountMismatch: true })).toEqual(doc);
    doc.data.transactions![1].recurringPaymentOccurrence!.paidAmount = '190.00';
    delete (doc.data.transactions![1].recurringPaymentOccurrence as { futureAmountAppliedAt?: string | null }).futureAmountAppliedAt;
    expect(errorPath(doc).path).toBe('data.transactions[1].recurringPaymentOccurrence.futureAmountAppliedAt');
    doc.data.transactions![1].recurringPaymentOccurrence!.futureAmountAppliedAt = null;
    doc.data.transactions![2].recurringPaymentOccurrence!.advancesSchedule = false;
    expect(errorPath(doc).path).toBe('data.transactions[2].occurredAt');
    doc.data.transactions![2].recurringPaymentRef = undefined;
    expect(errorPath(doc).path).toBe('data.transactions[2].recurringPaymentOccurrence');
  });

  it('accepts subscription history links and rejects a non-expense history row', () => {
    const valid = completeDocument();
    valid.data.transactions!.push({
      ref: 'subscription-history',
      accountRef: 'card',
      categoryRef: 'food',
      recurringPaymentRef: 'subscription',
      type: 'EXPENSE',
      amount: '190',
      occurredAt: '2026-09-05T09:00:00.000Z',
    });
    expect(validateFinanceImportDocument(valid)).toEqual(valid);

    const invalid = completeDocument();
    invalid.data.transactions!.push({
      ref: 'subscription-history',
      accountRef: 'card',
      recurringPaymentRef: 'subscription',
      type: 'INCOME',
      amount: '190',
      occurredAt: '2026-09-05T09:00:00.000Z',
    });
    expect(errorPath(invalid).path).toBe(
      'data.transactions[1].recurringPaymentRef',
    );
  });

  it('validates remembered sellers and default categories', () => {
    const categories = (rows: object[]) => {
      const document = completeDocument();
      const [first] = document.data.categories!;
      document.data.categories!.push(
        ...rows.map((row, index) => ({ ref: `extra-${index}`, name: `Extra ${index}`, type: first.type, ...row })),
      );
      return document;
    };
    const valid = categories([{ merchants: ['Shop'], isDefault: true }, { merchants: [], isDefault: false }]);
    expect(validateFinanceImportDocument(valid)).toBe(valid);
    const index = completeDocument().data.categories!.length;
    const path = (rows: object[]) => errorPath(categories(rows)).path;
    expect(path([{ merchants: ['Shop'] }, { merchants: [' shop '] }])).toBe(`data.categories[${index + 1}].merchants[0]`);
    expect(path([{ merchants: 'shop' }])).toBe(`data.categories[${index}].merchants`);
    expect(path([{ isDefault: true }, { isDefault: true }])).toBe(`data.categories[${index + 1}].isDefault`);
    expect(path([{ isDefault: true, archivedAt: '2026-09-08T11:00:00.000Z' }])).toBe(`data.categories[${index}].isDefault`);
  });

  it('rejects an invalid timezone and a negative savings allocation', () => {
    const timezone = completeDocument();
    timezone.data.debts![0].scheduleTimezone = 'Not/AZone';
    expect(errorPath(timezone).path).toBe('data.debts[0].scheduleTimezone');

    const savings = completeDocument();
    savings.data.savingsMovements![0] = {
      ref: 'release',
      accountRef: 'card',
      fromGoalRef: 'reserve',
      kind: 'RELEASE',
      amount: '1',
      occurredAt: '2026-09-08T11:00:00.000Z',
    };
    expect(errorPath(savings).path).toBe('data.savingsMovements[0].amount');
  });

  it('accepts a release dated before its allocation, but not more than was saved', () => {
    const document = completeDocument();
    document.data.savingsGoals![0].initialAmount = '50';
    document.data.savingsMovements = [
      {
        ref: 'later-allocation',
        accountRef: 'card',
        toGoalRef: 'reserve',
        kind: 'ALLOCATE',
        amount: '100',
        occurredAt: '2026-09-09T11:00:00.000Z',
      },
      {
        ref: 'early-release',
        accountRef: 'card',
        fromGoalRef: 'reserve',
        kind: 'RELEASE',
        amount: '75',
        occurredAt: '2026-09-08T11:00:00.000Z',
      },
    ];
    expect(validateFinanceImportDocument(document)).toBe(document);

    document.data.savingsMovements[1].amount = '100.01';
    expect(errorPath(document).path).toBe('data.savingsMovements[1].amount');
  });
});

describe('debt growth portability', () => {
  const growth = () => ({
    ref: 'growth',
    debtRef: 'alex-debt',
    transactionRef: 'coffee-1',
    amount: '0.123456789123456789',
    createdAt: '2026-09-08T10:00:00Z',
  });
  const document = () => ({
    ...completeDocument(),
    version: 2,
    data: { ...completeDocument().data, debtGrowths: [growth()] },
  });
  it('accepts precise growth amounts and older v2 files without growths', () => {
    const input = document();
    expect(validateFinanceImportDocument(input)).toBe(input);
    delete (input.data as { debtGrowths?: unknown }).debtGrowths;
    expect(validateFinanceImportDocument(input)).toBe(input);
  });
  it.each([
    { debtRef: 'unknown' },
    { transactionRef: 'unknown' },
    { amount: '0' },
    { amount: '-1' },
    { amount: 'NaN' },
    { amount: '0.0000000000000000000000000000001' },
    { amount: '1e35' },
  ])('rejects invalid growth %o', (change) => {
    const input = document();
    Object.assign(input.data.debtGrowths[0], change);
    expect(() => validateFinanceImportDocument(input)).toThrow(
      BadRequestException,
    );
  });
  it('rejects duplicate debt and transaction pairs', () => {
    const input = document();
    input.data.debtGrowths.push({ ...growth(), ref: 'another' });
    expect(() => validateFinanceImportDocument(input)).toThrow(
      BadRequestException,
    );
  });
});
