import { Prisma } from '@prisma/client';
import { fail } from './finance-import-validation';

const ExactDecimal = Prisma.Decimal.clone({ precision: 70 });

export type DebtImportSettlement = {
  /** Null for a non-cash offset. */
  transactionRef: string | null;
  path: string;
  balanceBefore: Prisma.Decimal;
  balanceAfter: Prisma.Decimal;
  occurredAt: number;
  debtVersion?: number;
};

export type DebtImportGrowth = {
  path: string;
  amount: Prisma.Decimal;
  debtVersion: number;
  reverses?: number;
};

export function readDebtEventVersion(
  value: unknown,
  debtVersion: unknown,
  path: string,
) {
  if (value === undefined) return undefined;
  if (
    !Number.isInteger(value) ||
    Number(value) < 2 ||
    Number(value) > Number(debtVersion ?? 1)
  )
    fail(path, 'Event version must be between 2 and the current debt version');
  return Number(value);
}

export function validateDebtPrincipalHistory(
  receipts: DebtImportSettlement[],
  growths: DebtImportGrowth[],
  currentBalance: Prisma.Decimal,
  amountPath: string,
) {
  const firstGrowthVersion = Math.min(
    ...growths.map((growth) => growth.debtVersion),
  );
  // During rollout legacy writers could still record a receipt without a
  // version. Before the first growth, decreasing balances determine order.
  const prefix = receipts
    .filter((receipt) => (receipt.debtVersion ?? 0) < firstGrowthVersion)
    .sort((left, right) => right.balanceBefore.cmp(left.balanceBefore));
  const rest = [
    ...growths,
    ...receipts.filter(
      (receipt) => (receipt.debtVersion ?? 0) >= firstGrowthVersion,
    ),
  ].sort((left, right) => left.debtVersion! - right.debtVersion!);
  const ordered = [...prefix, ...rest];
  const firstReceipt = ordered.find((event) => 'balanceBefore' in event);
  let startingBalance = new ExactDecimal(
    (firstReceipt?.balanceBefore ?? currentBalance).toString(),
  );
  for (const event of ordered) {
    if ('balanceBefore' in event) break;
    startingBalance = startingBalance.minus(event.amount);
  }
  if (!startingBalance.gt(0))
    fail(amountPath, 'The opening debt principal must be positive');

  let balance = startingBalance;
  let lastVersion = 1;
  let finalReceipt: DebtImportSettlement | undefined;
  for (const event of ordered) {
    if (event.debtVersion !== undefined) {
      if (event.debtVersion <= lastVersion)
        fail(`${event.path}.debtVersion`, 'Debt event versions must increase');
      lastVersion = event.debtVersion;
    }
    if (!balance.gt(0))
      fail(event.path, 'A closed debt cannot receive another event');
    if ('amount' in event) {
      if (
        event.reverses !== undefined &&
        (finalReceipt?.debtVersion ?? 0) <= event.reverses
      )
        fail(event.path, 'Reversed growth must precede a recorded settlement');
      balance = balance.plus(event.amount);
      if (!balance.gt(0))
        fail(event.path, 'Reversal exceeds the unpaid principal');
      continue;
    }
    if (!balance.eq(event.balanceBefore))
      fail(
        `${event.path}.balanceBefore`,
        'Debt history is not a continuous principal sequence',
      );
    balance = new ExactDecimal(event.balanceAfter.toString());
    finalReceipt = event;
  }
  if (!balance.eq(currentBalance))
    fail(amountPath, 'Debt balance must match its history');
  return finalReceipt;
}
