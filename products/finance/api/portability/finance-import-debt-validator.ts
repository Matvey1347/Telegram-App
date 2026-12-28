import { Prisma } from '@prisma/client';
import {
  type AnyRow,
  currency,
  decimal,
  exactKeys,
  fail,
  instant,
  object,
  requireRef,
  text,
  timezone,
} from '@consumer-finance/api/portability/finance-import-validation';
import {
  type DebtImportGrowth,
  type DebtImportSettlement,
  readDebtEventVersion,
  validateDebtPrincipalHistory,
} from './finance-import-debt-history';

const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const VALUATION_FIELDS = [
  'amountInDefaultCurrency',
  'exchangeRateToDefault',
  'valuationCurrency',
  'amountInValuationCurrency',
  'economicAmountInValuationCurrency',
  'exchangeRateToValuation',
  'valuationRateAt',
];

type ValidatedDebt = { row: AnyRow; path: string; amount: Prisma.Decimal };

function storedDecimal(value: unknown, path: string, allowZero = false) {
  decimal(value, path, allowZero);
  if (!DECIMAL.test(String(value))) fail(path, 'Expected a base-ten amount');
  const parsed = new ExactDecimal(String(value));
  if (parsed.decimalPlaces() > 30 || parsed.gte('1e35'))
    fail(path, 'Amount cannot be stored without overflow or rounding');
  return parsed;
}

function validateConvertedAmount(
  amount: Prisma.Decimal,
  rate: Prisma.Decimal,
  converted: Prisma.Decimal,
  path: string,
) {
  // Use the ledger's Prisma.Decimal significant-digit precision. PostgreSQL
  // stores the product at scale 30; the legacy import writer rounds to 8.
  const cash = new Prisma.Decimal(amount.toString());
  const expected = cash.mul(rate);
  if ([30, 8].some((scale) => expected.toDecimalPlaces(scale).eq(converted)))
    return;

  // Rates originate as JS numbers (at most 17 significant digits). A rate
  // smaller than 1e-14 may have been rounded by numeric(65,30) on storage.
  // Only there can a genuine re-export differ from cash × the persisted rate.
  if (rate.lt('1e-14')) {
    const halfStorageUnit = '5e-31';
    const lower = cash.mul(rate.minus(halfStorageUnit));
    const upper = cash.mul(rate.plus(halfStorageUnit));
    if (
      [30, 8].some(
        (scale) =>
          converted.gte(lower.toDecimalPlaces(scale)) &&
          converted.lte(upper.toDecimalPlaces(scale)),
      )
    )
      return;
  }
  fail(
    path,
    'Valuation amount must equal the cash amount converted at the stored rate',
  );
}

function validateValuation(
  input: unknown,
  path: string,
  amount: Prisma.Decimal,
  settlementCurrency: string,
) {
  const row = object(input, path);
  exactKeys(row, path, VALUATION_FIELDS);
  const defaultAmount = storedDecimal(
    row.amountInDefaultCurrency,
    `${path}.amountInDefaultCurrency`,
    true,
  );
  const defaultRate = storedDecimal(
    row.exchangeRateToDefault,
    `${path}.exchangeRateToDefault`,
  );
  validateConvertedAmount(
    amount,
    defaultRate,
    defaultAmount,
    `${path}.amountInDefaultCurrency`,
  );

  // The settlement receipt table postdates immutable USD valuation. Old
  // read-only exports can omit the whole snapshot; supplied snapshots cannot
  // make a receipt transaction partially or wholly unvalued.
  if (row.valuationCurrency !== 'USD')
    fail(
      `${path}.valuationCurrency`,
      'Settlement valuation currency must be USD',
    );
  const usdAmount = storedDecimal(
    row.amountInValuationCurrency,
    `${path}.amountInValuationCurrency`,
    true,
  );
  const usdRate = storedDecimal(
    row.exchangeRateToValuation,
    `${path}.exchangeRateToValuation`,
  );
  if (settlementCurrency === 'USD' && !usdRate.eq(1))
    fail(
      `${path}.exchangeRateToValuation`,
      'A USD settlement must use a USD valuation rate of one',
    );
  if (
    !storedDecimal(
      row.economicAmountInValuationCurrency,
      `${path}.economicAmountInValuationCurrency`,
      true,
    ).isZero()
  )
    fail(
      `${path}.economicAmountInValuationCurrency`,
      'Settlement economic valuation must be zero',
    );
  instant(row.valuationRateAt, `${path}.valuationRateAt`);
  validateConvertedAmount(
    amount,
    usdRate,
    usdAmount,
    `${path}.amountInValuationCurrency`,
  );
}

function validateDebtOrigin(debt: ValidatedDebt, transaction: AnyRow) {
  const { row, path } = debt;
  const direction = row.direction === 'I_OWE';
  const isDirectOrigin =
    transaction.type === (direction ? 'INCOME' : 'EXPENSE') &&
    transaction.purpose === (direction ? 'PASS_THROUGH' : 'DEBT_REPAYMENT');
  const isSharedExpense =
    !direction &&
    transaction.type === 'EXPENSE' &&
    (transaction.purpose == null || transaction.purpose === 'ORDINARY');
  if (
    row.accountRef !== transaction.accountRef ||
    (!isDirectOrigin && !isSharedExpense) ||
    transaction.recurringPaymentRef != null
  )
    fail(
      `${path}.originTransactionRef`,
      'Transaction cannot be the origin of this debt',
    );
}

function validateUnreceiptedFinalSettlement(
  debt: ValidatedDebt,
  transaction: AnyRow,
  version: 1 | 2,
) {
  const { row, path, amount } = debt;
  const outgoing = row.direction === 'I_OWE';
  const expectedType = outgoing ? 'EXPENSE' : 'INCOME';
  const settlementPath = `${path}.settlementTransactionRef`;
  if (version === 2 && amount.isZero()) {
    // Application settlements before receipts existed already stored a zero
    // balance and could use a different account. Preserve the final link.
    if (
      transaction.type !== expectedType ||
      transaction.purpose !== (outgoing ? 'DEBT_REPAYMENT' : 'REIMBURSEMENT') ||
      Date.parse(String(transaction.occurredAt)) !==
        Date.parse(String(row.settledAt))
    )
      fail(
        settlementPath,
        'Legacy settlement must match the debt direction and settlement time',
      );
  } else if (
    transaction.accountRef !== row.accountRef ||
    transaction.type !== expectedType ||
    !new Prisma.Decimal(String(transaction.amount)).eq(amount)
  ) {
    fail(
      settlementPath,
      'Settlement transaction must match the debt account, direction and amount',
    );
  }
}

export function validateFinanceImportDebts(input: {
  version: 1 | 2;
  debts: AnyRow[];
  settlements: AnyRow[];
  growths: AnyRow[];
  accountRefs: ReadonlySet<string>;
  accountByRef: ReadonlyMap<string, AnyRow>;
  transactionRefs: ReadonlySet<string>;
  transactionByRef: ReadonlyMap<string, AnyRow>;
}) {
  const {
    version,
    debts,
    settlements,
    growths,
    accountRefs,
    accountByRef,
    transactionRefs,
    transactionByRef,
  } = input;
  const debtsByRef = new Map<string, ValidatedDebt>();
  const finalDebtsByTransaction = new Map<string, string>();
  const originTransactions = new Set<string>();

  debts.forEach((row, index) => {
    const path = `data.debts[${index}]`;
    requireRef(row.accountRef, `${path}.accountRef`, accountRefs);
    requireRef(
      row.settlementTransactionRef,
      `${path}.settlementTransactionRef`,
      transactionRefs,
      true,
    );
    if (row.direction !== 'I_OWE' && row.direction !== 'OWED_TO_ME')
      fail(`${path}.direction`, 'Expected one of: I_OWE, OWED_TO_ME');
    if (row.status != null && row.status !== 'OPEN' && row.status !== 'SETTLED')
      fail(`${path}.status`, 'Expected one of: OPEN, SETTLED');
    text(row.name, `${path}.name`, { max: 120 });
    const status = row.status ?? 'OPEN';
    const amountPath = `${path}.amount`;
    let amount: Prisma.Decimal;
    if (version === 2) {
      amount = storedDecimal(row.amount, amountPath, status === 'SETTLED');
    } else {
      decimal(row.amount, amountPath);
      amount = new Prisma.Decimal(String(row.amount));
    }
    instant(row.dueAt, `${path}.dueAt`);
    timezone(row.scheduleTimezone, `${path}.scheduleTimezone`);
    text(row.note, `${path}.note`, { optional: true, max: 500 });
    instant(row.settledAt, `${path}.settledAt`, true);
    const settlementRef =
      typeof row.settlementTransactionRef === 'string'
        ? row.settlementTransactionRef
        : null;
    // A debt closed by an offset has no final transaction; its history proves it.
    const closedByOffset =
      settlementRef === null &&
      settlements.some(
        (entry) => entry.debtRef === row.ref && entry.counterDebtRef != null,
      );
    if (
      status === 'SETTLED' &&
      ((!settlementRef && !closedByOffset) || !row.settledAt)
    )
      fail(
        path,
        'A settled debt requires settledAt and settlementTransactionRef',
      );
    if (status === 'OPEN' && (settlementRef || row.settledAt))
      fail(path, 'An open debt cannot have settlement fields');
    if (settlementRef) {
      if (finalDebtsByTransaction.has(settlementRef))
        fail(
          'data.debts',
          'A settlement transaction can only be linked to one debt',
        );
      finalDebtsByTransaction.set(settlementRef, row.ref);
    }
    const debt = { row, path, amount };
    debtsByRef.set(row.ref, debt);
    if (version === 1) return;
    text(row.emoji, `${path}.emoji`, { optional: true, max: 2048 });
    if (
      row.version !== undefined &&
      (!Number.isInteger(row.version) ||
        Number(row.version) < 1 ||
        Number(row.version) > 2_147_483_647)
    )
      fail(`${path}.version`, 'Expected a positive signed 32-bit integer');
    requireRef(
      row.originTransactionRef,
      `${path}.originTransactionRef`,
      transactionRefs,
      true,
    );
    if (typeof row.originTransactionRef === 'string') {
      const origin = transactionByRef.get(row.originTransactionRef)!;
      validateDebtOrigin(debt, origin);
      if (
        originTransactions.has(row.originTransactionRef) &&
        origin.purpose != null &&
        origin.purpose !== 'ORDINARY'
      )
        fail(
          `${path}.originTransactionRef`,
          'A direct origin transaction can only belong to one debt',
        );
      originTransactions.add(row.originTransactionRef);
    }
  });

  for (const [transactionRef, debtRef] of finalDebtsByTransaction) {
    if (originTransactions.has(transactionRef))
      fail(
        `${debtsByRef.get(debtRef)!.path}.settlementTransactionRef`,
        'Settlement transaction cannot also be a debt origin',
      );
  }

  const debtRefs = new Set(debtsByRef.keys());
  const growthsByDebt = new Map<string, DebtImportGrowth[]>();
  const allocated = new Map<string, Prisma.Decimal>();
  growths.forEach((row, index) => {
    const path = `data.debtGrowths[${index}]`;
    const debtRef = String(row.debtRef);
    const debt = debtsByRef.get(debtRef)!;
    const debtVersion = readDebtEventVersion(
      row.debtVersion,
      debt.row.version,
      `${path}.debtVersion`,
    );
    const reversedVersion = readDebtEventVersion(
      row.reversedDebtVersion,
      debt.row.version,
      `${path}.reversedDebtVersion`,
    );
    if (
      reversedVersion !== undefined &&
      (debtVersion === undefined ||
        reversedVersion <= debtVersion ||
        row.transactionRef !== null)
    )
      fail(
        `${path}.reversedDebtVersion`,
        'Reversal must follow growth and have no expense link',
      );
    if (debtVersion === undefined) return;
    const amount = storedDecimal(row.amount, `${path}.amount`);
    const history = growthsByDebt.get(debtRef) ?? [];
    history.push({ path, amount, debtVersion });
    growthsByDebt.set(debtRef, history);
    if (reversedVersion !== undefined) {
      history.push({
        path,
        amount: amount.neg(),
        debtVersion: reversedVersion,
        reverses: debtVersion,
      });
      return;
    }
    const transactionRef = String(row.transactionRef);
    const transaction = transactionByRef.get(transactionRef)!;
    if (
      debt.row.direction !== 'OWED_TO_ME' ||
      transaction.type !== 'EXPENSE' ||
      (transaction.purpose ?? 'ORDINARY') !== 'ORDINARY' ||
      accountByRef.get(String(transaction.accountRef))?.currency !==
        accountByRef.get(String(debt.row.accountRef))?.currency ||
      transactionRef === debt.row.originTransactionRef ||
      transaction.recurringPaymentRef != null
    )
      fail(
        `${path}.transactionRef`,
        'Growth must link a shared expense in the debt account currency',
      );
    const share = (
      allocated.get(transactionRef) ??
      new ExactDecimal(String(transaction.economicAmount ?? transaction.amount))
    ).plus(amount);
    if (share.gt(String(transaction.amount)))
      fail(`${path}.amount`, 'Debt allocations exceed the shared expense');
    allocated.set(transactionRef, share);
  });
  const settlementTransactions = new Set<string>();
  // Both debts of an offset carry a receipt with the same amount and time.
  const offsetKey = (row: AnyRow, debt: unknown, counter: unknown) =>
    JSON.stringify([
      debt,
      counter,
      storedDecimal(row.amount, 'data.debtSettlementHistory').toFixed(),
      Date.parse(String(row.occurredAt)),
    ]);
  const offsetCounts = new Map<string, number>();
  for (const row of settlements) {
    if (row.counterDebtRef == null) continue;
    const key = offsetKey(row, row.debtRef, row.counterDebtRef);
    offsetCounts.set(key, (offsetCounts.get(key) ?? 0) + 1);
  }
  const validateOffset = (row: AnyRow, path: string, debt: ValidatedDebt) => {
    requireRef(row.counterDebtRef, `${path}.counterDebtRef`, debtRefs);
    const counter = debtsByRef.get(String(row.counterDebtRef))!;
    if (
      row.transactionRef != null ||
      row.valuation !== undefined ||
      row.debtVersion === undefined
    )
      fail(path, 'An offset has a debt version and no cash transaction');
    if (
      counter.row.direction === debt.row.direction ||
      accountByRef.get(String(counter.row.accountRef))?.currency !==
        row.currency ||
      offsetCounts.get(offsetKey(row, row.debtRef, row.counterDebtRef)) !==
        offsetCounts.get(offsetKey(row, row.counterDebtRef, row.debtRef))
    )
      fail(
        `${path}.counterDebtRef`,
        'An offset must be recorded on both opposite debts in one currency',
      );
    if (
      storedDecimal(row.amount, `${path}.amount`).gt(
        storedDecimal(row.balanceBefore, `${path}.balanceBefore`),
      )
    )
      fail(`${path}.amount`, 'An offset cannot exceed the remaining debt');
  };
  const historyByDebt = new Map<string, DebtImportSettlement[]>();
  settlements.forEach((row, index) => {
    const path = `data.debtSettlementHistory[${index}]`;
    requireRef(row.debtRef, `${path}.debtRef`, debtRefs);
    const debtRef = String(row.debtRef);
    const debt = debtsByRef.get(debtRef)!;
    const isOffset = row.counterDebtRef != null;
    if (isOffset) validateOffset(row, path, debt);
    else
      requireRef(row.transactionRef, `${path}.transactionRef`, transactionRefs);
    const transactionRef = isOffset ? null : String(row.transactionRef);
    const transaction =
      transactionRef === null ? null : transactionByRef.get(transactionRef)!;
    const linkedDebt =
      transactionRef === null
        ? undefined
        : finalDebtsByTransaction.get(transactionRef);
    if (
      transactionRef !== null &&
      (settlementTransactions.has(transactionRef) ||
        originTransactions.has(transactionRef) ||
        (linkedDebt !== undefined && linkedDebt !== debtRef))
    )
      fail(
        `${path}.transactionRef`,
        'Settlement transaction already belongs to another record',
      );
    if (transactionRef !== null) settlementTransactions.add(transactionRef);

    currency(row.currency, `${path}.currency`);
    if (
      row.currency !==
        accountByRef.get(String(debt.row.accountRef))!.currency ||
      (transaction !== null &&
        row.currency !==
          accountByRef.get(String(transaction.accountRef))!.currency)
    )
      fail(
        `${path}.currency`,
        'Settlement currency must match the debt and transaction accounts',
      );
    const amount = storedDecimal(row.amount, `${path}.amount`);
    const balanceBefore = storedDecimal(
      row.balanceBefore,
      `${path}.balanceBefore`,
    );
    const balanceAfter = storedDecimal(
      row.balanceAfter,
      `${path}.balanceAfter`,
      true,
    );
    if (!ExactDecimal.max(balanceBefore.minus(amount), 0).eq(balanceAfter))
      fail(
        `${path}.balanceAfter`,
        'Balance must equal the unpaid principal after the settlement',
      );
    instant(row.occurredAt, `${path}.occurredAt`);
    instant(row.createdAt, `${path}.createdAt`);
    const occurredAt = Date.parse(String(row.occurredAt));
    const outgoing = debt.row.direction === 'I_OWE';
    if (
      transaction !== null &&
      (transaction.type !== (outgoing ? 'EXPENSE' : 'INCOME') ||
      transaction.purpose !== (outgoing ? 'DEBT_REPAYMENT' : 'REIMBURSEMENT') ||
      transaction.recurringPaymentRef != null ||
      (Array.isArray(transaction.items) && transaction.items.length > 0) ||
      Date.parse(String(transaction.occurredAt)) !== occurredAt ||
      !storedDecimal(transaction.amount, `${path}.transactionRef`).eq(amount))
    )
      fail(
        `${path}.transactionRef`,
        'Settlement transaction must match its cash amount, direction, purpose and time',
      );
    if (row.valuation !== undefined)
      validateValuation(
        row.valuation,
        `${path}.valuation`,
        amount,
        String(row.currency),
      );
    const settlement = {
      transactionRef,
      path,
      balanceBefore,
      balanceAfter,
      occurredAt,
      debtVersion: readDebtEventVersion(
        row.debtVersion,
        debt.row.version,
        `${path}.debtVersion`,
      ),
    };
    const history = historyByDebt.get(debtRef);
    if (history) history.push(settlement);
    else historyByDebt.set(debtRef, [settlement]);
  });

  for (const [debtRef, debt] of debtsByRef) {
    const transactionRef = debt.row.settlementTransactionRef;
    const history = historyByDebt.get(debtRef) ?? [];
    const growthHistory = growthsByDebt.get(debtRef) ?? [];
    if (!history.length) {
      if (growthHistory.length)
        validateDebtPrincipalHistory(
          [],
          growthHistory,
          debt.amount,
          `${debt.path}.amount`,
        );
      if (typeof transactionRef === 'string')
        validateUnreceiptedFinalSettlement(
          debt,
          transactionByRef.get(transactionRef)!,
          version,
        );
      continue;
    }
    const final = validateDebtPrincipalHistory(
      history,
      growthHistory,
      debt.amount,
      `${debt.path}.amount`,
    )!;
    if (
      debt.row.status === 'SETTLED' &&
      (!final.balanceAfter.isZero() ||
        (transactionRef ?? null) !== final.transactionRef ||
        Date.parse(String(debt.row.settledAt)) !== final.occurredAt)
    )
      fail(
        `${debt.path}.settlementTransactionRef`,
        'Settled debt must link the receipt that reduced its balance to zero',
      );
  }
}
