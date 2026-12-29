import type { ConsumerFinanceImportDocument } from '@telegram-system/shared';
import { Prisma } from '@prisma/client';
import { validateFinanceImportDebts } from '@consumer-finance/api/portability/finance-import-debt-validator';
import {
  type AnyRow,
  currency,
  debtFieldsV2,
  debtSettlementHistoryFields,
  decimal,
  exactKeys,
  fail,
  financeImportSections,
  type ImportSection,
  instant,
  object,
  oneOf,
  refs,
  requireRef,
  sectionFields,
  text,
  timezone,
  validateBase,
  validateReferenceGraph,
} from '@consumer-finance/api/portability/finance-import-validation';
import { validateFinanceImportLedger } from '@consumer-finance/api/portability/finance-import-ledger-validator';
import { validateFinanceImportRefunds } from './finance-import-refund-validator';
import { validateFinanceRecurringRevisions } from './finance-import-recurring-revisions';

const FORMAT = 'telegram-system.consumer-finance';
const MAX_TOTAL_ROWS = 5_000;
const MAX_SECTION_ROWS = 5_000;
const sections = financeImportSections;

function validateRows(
  input: unknown,
  section: string,
  fields: readonly string[],
): AnyRow[] {
  const value = input ?? [];
  const path = `data.${section}`;
  if (!Array.isArray(value)) fail(path, 'Expected an array');
  if (value.length > MAX_SECTION_ROWS)
    fail(path, `Section exceeds ${MAX_SECTION_ROWS} rows`);
  const rows = value.map((item, index) => {
    const rowPath = `${path}[${index}]`;
    const row = object(item, rowPath) as AnyRow;
    exactKeys(row, rowPath, fields);
    validateBase(row, rowPath);
    return row;
  });
  if (new Set(rows.map((row) => row.ref)).size !== rows.length)
    fail(path, 'Duplicate ref values are not allowed');
  return rows;
}

export function validateFinanceImportDocument(
  input: unknown,
  options: { allowHistoricalAmountMismatch?: boolean } = {},
): ConsumerFinanceImportDocument {
  const root = object(input, '$');
  exactKeys(root, '$', ['format', 'version', 'mode', 'settings', 'data']);
  if (root.format !== FORMAT) fail('format', `Expected ${FORMAT}`);
  if (root.version !== 1 && root.version !== 2)
    fail('version', 'Only import format versions 1 and 2 are supported');
  const version = root.version;
  if (root.mode !== 'ADD' && root.mode !== 'REPLACE')
    fail('mode', 'Expected one of: ADD, REPLACE');
  if (root.settings != null) {
    const settings = object(root.settings, 'settings');
    exactKeys(settings, 'settings', [
      'defaultCurrency',
      'timezone',
      'locale',
      'displayName',
    ]);
    if (settings.defaultCurrency != null)
      currency(settings.defaultCurrency, 'settings.defaultCurrency');
    if (settings.timezone != null)
      timezone(settings.timezone, 'settings.timezone');
    if (settings.locale != null)
      oneOf(settings.locale, 'settings.locale', ['uk', 'ru', 'en']);
    if (settings.displayName != null)
      text(settings.displayName, 'settings.displayName', { max: 120 });
  }
  const rawData = object(root.data, 'data');
  exactKeys(
    rawData,
    'data',
    version === 1
      ? sections
      : [...sections, 'debtSettlementHistory', 'debtGrowths'],
  );
  const data = Object.fromEntries(
    sections.map((section) => [
      section,
      validateRows(
        rawData[section],
        section,
        version === 2 && section === 'debts'
          ? debtFieldsV2
          : sectionFields[section],
      ),
    ]),
  ) as Record<ImportSection, AnyRow[]>;
  const settlements =
    version === 2
      ? validateRows(
          rawData.debtSettlementHistory,
          'debtSettlementHistory',
          debtSettlementHistoryFields,
        )
      : [];
  const growths =
    version === 2
      ? validateRows(rawData.debtGrowths, 'debtGrowths', [
          'ref',
          'debtRef',
          'transactionRef',
          'amount',
          'debtVersion',
          'reversedDebtVersion',
          'createdAt',
        ])
      : [];
  const total = sections.reduce(
    (sum, section) => sum + data[section].length,
    settlements.length + growths.length,
  );
  const itemTotal = data.transactions.reduce(
    (sum, row) => sum + (Array.isArray(row.items) ? row.items.length : 0),
    0,
  );
  if (!total && root.settings == null)
    fail('data', 'At least one row or settings object is required');
  if (total + itemTotal > MAX_TOTAL_ROWS)
    fail('data', `Import exceeds ${MAX_TOTAL_ROWS} rows`);

  const {
    accountRefs,
    categoryRefs,
    transactionRefs,
    accountByRef,
    categoryByRef,
    transactionByRef,
  } = validateFinanceImportLedger(data);
  const growthPairs = new Set<string>();
  const debtRefs = refs(data, 'debts');
  for (const [index, row] of growths.entries()) {
    const path = `data.debtGrowths[${index}]`;
    requireRef(row.debtRef, `${path}.debtRef`, debtRefs);
    requireRef(
      row.transactionRef,
      `${path}.transactionRef`,
      transactionRefs,
      row.reversedDebtVersion !== undefined,
    );
    text(row.amount, `${path}.amount`, { max: 80 });
    try {
      const amount = new Prisma.Decimal(row.amount as string);
      if (
        !amount.isFinite() ||
        !amount.gt(0) ||
        !amount.eq(amount.toDecimalPlaces(30)) ||
        amount.gte('1e35')
      )
        fail(`${path}.amount`, 'Expected a positive amount');
    } catch {
      fail(`${path}.amount`, 'Expected a positive amount');
    }
    instant(row.createdAt, `${path}.createdAt`);
    if (row.transactionRef == null) continue;
    const pair = JSON.stringify([row.debtRef, row.transactionRef]);
    if (growthPairs.has(pair))
      fail(path, 'Duplicate debt and transaction pair');
    growthPairs.add(pair);
  }
  const transferRefs = refs(data, 'transfers');
  validateFinanceImportRefunds(data.transactions, data.debts, growths, accountByRef, transactionByRef);
  const goalRefs = refs(data, 'savingsGoals');
  const investmentRefs = refs(data, 'investments');
  const regularPaymentRefs = refs(data, 'regularPayments');
  const valuationRefs = refs(data, 'investmentValuations');
  const transferByRef = new Map(data.transfers.map((row) => [row.ref, row]));
  const goalByRef = new Map(data.savingsGoals.map((row) => [row.ref, row]));
  data.transfers.forEach((row, index) => {
    const path = `data.transfers[${index}]`;
    requireRef(row.fromAccountRef, `${path}.fromAccountRef`, accountRefs);
    requireRef(row.toAccountRef, `${path}.toAccountRef`, accountRefs);
    if (row.fromAccountRef === row.toAccountRef)
      fail(path, 'Transfer accounts must differ');
    decimal(row.fromAmount, `${path}.fromAmount`);
    decimal(row.toAmount, `${path}.toAmount`);
    instant(row.occurredAt, `${path}.occurredAt`);
    text(row.description, `${path}.description`, { optional: true, max: 240 });
  });
  data.limits.forEach((row, index) => {
    requireRef(
      row.categoryRef,
      `data.limits[${index}].categoryRef`,
      categoryRefs,
    );
    decimal(row.amount, `data.limits[${index}].amount`);
    currency(row.currency, `data.limits[${index}].currency`);
    if (
      typeof row.categoryRef !== 'string' ||
      categoryByRef.get(row.categoryRef)?.type !== 'EXPENSE'
    )
      fail(
        `data.limits[${index}].categoryRef`,
        'Limits require an EXPENSE category',
      );
  });
  data.reminders.forEach((row, index) => {
    const path = `data.reminders[${index}]`;
    text(row.name, `${path}.name`, { max: 120 });
    decimal(row.amount, `${path}.amount`);
    currency(row.currency, `${path}.currency`);
    if (
      !Number.isInteger(row.dayOfMonth) ||
      Number(row.dayOfMonth) < 1 ||
      Number(row.dayOfMonth) > 31
    )
      fail(`${path}.dayOfMonth`, 'Expected an integer from 1 to 31');
    if (
      row.reminderOffsetMinutes != null &&
      (!Number.isInteger(row.reminderOffsetMinutes) ||
        Number(row.reminderOffsetMinutes) < 0 ||
        Number(row.reminderOffsetMinutes) > 43_200)
    )
      fail(
        `${path}.reminderOffsetMinutes`,
        'Expected an integer from 0 to 43200',
      );
    if (row.enabled != null && typeof row.enabled !== 'boolean')
      fail(`${path}.enabled`, 'Expected a boolean');
    instant(row.nextOccurrenceAt, `${path}.nextOccurrenceAt`);
  });
  validateFinanceImportDebts({
    version,
    debts: data.debts,
    settlements,
    growths,
    accountRefs,
    accountByRef,
    transactionRefs,
    transactionByRef,
  });
  let recurringRevisionCount = 0;
  data.regularPayments.forEach((row, index) => {
    const path = `data.regularPayments[${index}]`;
    recurringRevisionCount += validateFinanceRecurringRevisions(row, path);
    if (recurringRevisionCount > MAX_TOTAL_ROWS)
      fail('data.regularPayments', 'Too many regular payment revisions');
    requireRef(row.accountRef, `${path}.accountRef`, accountRefs);
    requireRef(row.categoryRef, `${path}.categoryRef`, categoryRefs, true);
    text(row.name, `${path}.name`, { max: 120 });
    decimal(row.amount, `${path}.amount`);
    oneOf(row.recurrence, `${path}.recurrence`, [
      'DAILY',
      'WEEKLY',
      'MONTHLY',
      'YEARLY',
    ]);
    if (
      row.intervalCount != null &&
      (!Number.isInteger(row.intervalCount) ||
        Number(row.intervalCount) < 1 ||
        Number(row.intervalCount) > 3650)
    )
      fail(
        `${path}.intervalCount`,
        'Interval count must be an integer from 1 to 3650',
      );
    if (
      row.anchorDay != null &&
      (!Number.isInteger(row.anchorDay) || Number(row.anchorDay) < 1 || Number(row.anchorDay) > 31)
    )
      fail(`${path}.anchorDay`, 'Anchor day must be an integer from 1 to 31');
    if (
      row.anchorMonth != null &&
      (!Number.isInteger(row.anchorMonth) || Number(row.anchorMonth) < 1 || Number(row.anchorMonth) > 12)
    )
      fail(`${path}.anchorMonth`, 'Anchor month must be an integer from 1 to 12');
    if (row.status != null)
      oneOf(row.status, `${path}.status`, ['ACTIVE', 'PAUSED', 'CANCELED']);
    if (row.necessity != null)
      oneOf(row.necessity, `${path}.necessity`, [
        'UNSPECIFIED',
        'REQUIRED',
        'DISCRETIONARY',
      ]);
    instant(row.nextOccurrenceAt, `${path}.nextOccurrenceAt`);
    timezone(row.scheduleTimezone, `${path}.scheduleTimezone`);
    text(row.note, `${path}.note`, { optional: true, max: 500 });
    if (
      typeof row.categoryRef === 'string' &&
      categoryByRef.get(row.categoryRef)?.type !== 'EXPENSE'
    )
      fail(
        `${path}.categoryRef`,
        'Regular payments require an EXPENSE category',
      );
  });
  const historicOccurrenceKeys = new Set<string>();
  data.transactions.forEach((row, index) => {
    const path = `data.transactions[${index}]`;
    let occurrence: Record<string, unknown> | undefined;
    if (row.recurringPaymentOccurrence != null) {
      const occurrencePath = `${path}.recurringPaymentOccurrence`;
      occurrence = object(row.recurringPaymentOccurrence, occurrencePath);
      exactKeys(occurrence, occurrencePath, [
        'scheduledFor', 'scheduledAmount', 'paidAmount', 'currency',
        'advancesSchedule', 'confirmedAt', 'futureAmountAppliedAt',
        'configVersion',
      ]);
      if (typeof row.recurringPaymentRef !== 'string')
        fail(occurrencePath, 'A recurring payment reference is required');
      instant(occurrence.scheduledFor, `${occurrencePath}.scheduledFor`);
      decimal(occurrence.scheduledAmount, `${occurrencePath}.scheduledAmount`);
      decimal(occurrence.paidAmount, `${occurrencePath}.paidAmount`);
      if (!options.allowHistoricalAmountMismatch && !new Prisma.Decimal(occurrence.paidAmount as string).equals(new Prisma.Decimal(row.amount as string)))
        fail(`${occurrencePath}.paidAmount`, 'Paid amount must match the transaction amount');
      currency(occurrence.currency, `${occurrencePath}.currency`);
      if (typeof occurrence.advancesSchedule !== 'boolean')
        fail(`${occurrencePath}.advancesSchedule`, 'Expected a boolean');
      instant(occurrence.confirmedAt, `${occurrencePath}.confirmedAt`);
      if (occurrence.futureAmountAppliedAt === undefined)
        fail(`${occurrencePath}.futureAmountAppliedAt`, 'Expected a date/time or null');
      instant(occurrence.futureAmountAppliedAt, `${occurrencePath}.futureAmountAppliedAt`, true);
      if (occurrence.configVersion != null && (!Number.isInteger(occurrence.configVersion) || Number(occurrence.configVersion) < 1 || Number(occurrence.configVersion) > 2147483647))
        fail(`${occurrencePath}.configVersion`, 'Expected a positive integer version');
    }
    requireRef(
      row.recurringPaymentRef,
      `${path}.recurringPaymentRef`,
      regularPaymentRefs,
      true,
    );
    if (typeof row.recurringPaymentRef !== 'string') return;
    if (row.type !== 'EXPENSE' || (row.purpose ?? 'ORDINARY') !== 'ORDINARY')
      fail(
        `${path}.recurringPaymentRef`,
        'A recurring payment history row must be an ordinary EXPENSE transaction',
      );
    const scheduledFor = occurrence?.scheduledFor ?? row.occurredAt;
    const key = `${row.recurringPaymentRef}:${new Date(scheduledFor as string).toISOString()}:${occurrence?.advancesSchedule ?? true}`;
    if (historicOccurrenceKeys.has(key))
      fail(
        `${path}.occurredAt`,
        'A recurring payment can have only one imported payment at the same timestamp',
      );
    historicOccurrenceKeys.add(key);
  });
  data.savingsGoals.forEach((row, index) => {
    const path = `data.savingsGoals[${index}]`;
    text(row.name, `${path}.name`, { max: 120 });
    decimal(row.targetAmount, `${path}.targetAmount`);
    if (row.initialAmount != null)
      decimal(row.initialAmount, `${path}.initialAmount`, true);
    currency(row.currency, `${path}.currency`);
    instant(row.targetDate, `${path}.targetDate`, true);
    text(row.note, `${path}.note`, { optional: true, max: 1000 });
    if (row.status != null)
      oneOf(row.status, `${path}.status`, ['ACTIVE', 'COMPLETED', 'ARCHIVED']);
  });
  const linkedTransferRefs = data.savingsMovements
    .map((row) => row.linkedTransferRef)
    .filter((ref): ref is string => typeof ref === 'string');
  if (new Set(linkedTransferRefs).size !== linkedTransferRefs.length)
    fail(
      'data.savingsMovements',
      'A transfer can only be linked to one savings movement',
    );
  data.savingsMovements.forEach((row, index) => {
    const path = `data.savingsMovements[${index}]`;
    requireRef(row.accountRef, `${path}.accountRef`, accountRefs);
    requireRef(row.fromGoalRef, `${path}.fromGoalRef`, goalRefs, true);
    requireRef(row.toGoalRef, `${path}.toGoalRef`, goalRefs, true);
    requireRef(
      row.linkedTransferRef,
      `${path}.linkedTransferRef`,
      transferRefs,
      true,
    );
    oneOf(row.kind, `${path}.kind`, ['ALLOCATE', 'RELEASE', 'REALLOCATE']);
    const from = typeof row.fromGoalRef === 'string' ? row.fromGoalRef : null;
    const to = typeof row.toGoalRef === 'string' ? row.toGoalRef : null;
    if (
      (row.kind === 'ALLOCATE' && (!to || from)) ||
      (row.kind === 'RELEASE' && (!from || to)) ||
      (row.kind === 'REALLOCATE' && (!from || !to || from === to))
    )
      fail(path, 'Savings movement references do not match its kind');
    const accountCurrency =
      typeof row.accountRef === 'string'
        ? accountByRef.get(row.accountRef)?.currency
        : undefined;
    if (
      (from && goalByRef.get(from)?.currency !== accountCurrency) ||
      (to && goalByRef.get(to)?.currency !== accountCurrency)
    )
      fail(path, 'Savings goal and account currencies must match');
    decimal(row.amount, `${path}.amount`);
    instant(row.occurredAt, `${path}.occurredAt`);
    text(row.note, `${path}.note`, { optional: true, max: 1000 });
    if (typeof row.linkedTransferRef === 'string') {
      if (row.kind === 'REALLOCATE')
        fail(
          `${path}.linkedTransferRef`,
          'A reallocation cannot be linked to an account transfer',
        );
      const transfer = transferByRef.get(row.linkedTransferRef)!;
      const movementAmount = new Prisma.Decimal(String(row.amount));
      const valid =
        row.kind === 'ALLOCATE'
          ? transfer.toAccountRef === row.accountRef &&
            accountByRef.get(String(transfer.toAccountRef))?.currency ===
              accountCurrency &&
            new Prisma.Decimal(String(transfer.toAmount)).gte(movementAmount)
          : transfer.fromAccountRef === row.accountRef &&
            accountByRef.get(String(transfer.fromAccountRef))?.currency ===
              accountCurrency &&
            new Prisma.Decimal(String(transfer.fromAmount)).gte(movementAmount);
      if (!valid)
        fail(
          `${path}.linkedTransferRef`,
          'Transfer direction, account, currency or amount does not match this movement',
        );
    }
  });
  const allocatedByGoal = new Map(
    data.savingsGoals.map((row) => [row.ref, new Prisma.Decimal(0)]),
  );
  const orderedMovements = data.savingsMovements
    .map((row, index) => ({ row, index }))
    .sort(
      (left, right) =>
        Date.parse(String(left.row.occurredAt)) -
          Date.parse(String(right.row.occurredAt)) || left.index - right.index,
    );
  for (const { row, index } of orderedMovements) {
    const amount = new Prisma.Decimal(String(row.amount));
    if (typeof row.fromGoalRef === 'string') {
      const ref = row.fromGoalRef;
      const remaining = (
        allocatedByGoal.get(ref) ?? new Prisma.Decimal(0)
      ).minus(amount);
      if (remaining.isNegative())
        fail(
          `data.savingsMovements[${index}].amount`,
          'Savings movements cannot release more than the goal has accumulated at that time',
        );
      allocatedByGoal.set(ref, remaining);
    }
    if (typeof row.toGoalRef === 'string') {
      const ref = row.toGoalRef;
      allocatedByGoal.set(
        ref,
        (allocatedByGoal.get(ref) ?? new Prisma.Decimal(0)).plus(amount),
      );
    }
  }
  const investmentByRef = new Map(
    data.investments.map((row) => [row.ref, row]),
  );
  data.investments.forEach((row, index) => {
    const path = `data.investments[${index}]`;
    text(row.name, `${path}.name`, { max: 120 });
    text(row.description, `${path}.description`, {
      optional: true,
      max: 2000,
    });
    currency(row.currency, `${path}.currency`);
    oneOf(row.type, `${path}.type`, [
      'BUSINESS',
      'REAL_ESTATE',
      'SECURITIES',
      'CRYPTO',
      'DIGITAL_ASSET',
      'PHYSICAL_ASSET',
      'OTHER',
    ]);
    if (row.status != null)
      oneOf(row.status, `${path}.status`, ['ACTIVE', 'CLOSED', 'ARCHIVED']);
    instant(row.startedAt, `${path}.startedAt`);
    instant(row.closedAt, `${path}.closedAt`, true);
    const status = row.status ?? 'ACTIVE';
    if (status === 'CLOSED' && typeof row.closedAt !== 'string')
      fail(`${path}.closedAt`, 'A closed investment must have a closing date');
    if (status === 'ACTIVE' && row.closedAt != null)
      fail(
        `${path}.closedAt`,
        'An active investment cannot have a closing date',
      );
    if (
      typeof row.closedAt === 'string' &&
      Date.parse(row.closedAt) < Date.parse(String(row.startedAt))
    )
      fail(`${path}.closedAt`, 'Investment cannot close before it starts');
  });
  data.investmentCashFlows.forEach((row, index) => {
    const path = `data.investmentCashFlows[${index}]`;
    requireRef(row.investmentRef, `${path}.investmentRef`, investmentRefs);
    requireRef(row.accountRef, `${path}.accountRef`, accountRefs);
    oneOf(row.kind, `${path}.kind`, ['CONTRIBUTION', 'RETURN']);
    decimal(row.amount, `${path}.amount`);
    instant(row.occurredAt, `${path}.occurredAt`);
    text(row.note, `${path}.note`, { optional: true, max: 1000 });
    if (
      Date.parse(String(row.occurredAt)) <
      Date.parse(
        String(investmentByRef.get(String(row.investmentRef))!.startedAt),
      )
    )
      fail(
        `${path}.occurredAt`,
        'Investment cash flow cannot precede the investment',
      );
    const investment = investmentByRef.get(String(row.investmentRef))!;
    if (
      typeof investment.closedAt === 'string' &&
      Date.parse(String(row.occurredAt)) > Date.parse(investment.closedAt)
    )
      fail(
        `${path}.occurredAt`,
        'Investment cash flow cannot follow the investment closing date',
      );
  });
  const correctedRefs = data.investmentValuations
    .map((row) => row.correctsRef)
    .filter((ref): ref is string => typeof ref === 'string');
  if (new Set(correctedRefs).size !== correctedRefs.length)
    fail('data.investmentValuations', 'A valuation can only be corrected once');
  data.investmentValuations.forEach((row, index) => {
    const path = `data.investmentValuations[${index}]`;
    requireRef(row.investmentRef, `${path}.investmentRef`, investmentRefs);
    requireRef(row.correctsRef, `${path}.correctsRef`, valuationRefs, true);
    if (
      typeof row.correctsRef === 'string' &&
      data.investmentValuations.find(
        (candidate) => candidate.ref === row.correctsRef,
      )?.investmentRef !== row.investmentRef
    )
      fail(
        `${path}.correctsRef`,
        'A valuation can only correct the same investment',
      );
    decimal(row.value, `${path}.value`, true);
    instant(row.valuedAt, `${path}.valuedAt`);
    instant(row.createdAt, `${path}.createdAt`, true);
    text(row.note, `${path}.note`, { optional: true, max: 1000 });
    if (
      Date.parse(String(row.valuedAt)) <
      Date.parse(
        String(investmentByRef.get(String(row.investmentRef))!.startedAt),
      )
    )
      fail(
        `${path}.valuedAt`,
        'Investment valuation cannot precede the investment',
      );
    const investment = investmentByRef.get(String(row.investmentRef))!;
    if (
      typeof investment.closedAt === 'string' &&
      Date.parse(String(row.valuedAt)) > Date.parse(investment.closedAt)
    )
      fail(
        `${path}.valuedAt`,
        'Investment valuation cannot follow the investment closing date',
      );
  });
  validateReferenceGraph(
    data.investmentValuations,
    'correctsRef',
    'data.investmentValuations',
    'Valuation correction cycle detected',
  );
  return input as ConsumerFinanceImportDocument;
}

export { financeImportSections } from '@consumer-finance/api/portability/finance-import-validation';
