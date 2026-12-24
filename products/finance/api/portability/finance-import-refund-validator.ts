import { Prisma } from '@prisma/client';
import {
  type AnyRow, decimal, exactKeys, fail, object, text,
} from './finance-import-validation';

const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });

export function validateFinanceImportRefunds(
  transactions: AnyRow[],
  debts: AnyRow[],
  growths: AnyRow[],
  accountByRef: ReadonlyMap<string, AnyRow>,
  transactionByRef: ReadonlyMap<string, AnyRow>,
) {
  const debtOrigins = new Map(debts.map((debt) => [debt.ref, debt.originTransactionRef]));
  const growthPairs = new Set(growths.map((growth) => JSON.stringify([growth.debtRef, growth.transactionRef])));
  const refunds = new Map<string, { count: number; total: Prisma.Decimal }>();
  const linkedDebts = new Set<string>();
  for (const [index, row] of transactions.entries()) {
    if (row.refund == null) continue;
    const path = `data.transactions[${index}].refund`;
    const refund = object(row.refund, path);
    exactKeys(refund, path, ['expenseRef', 'participant', 'debtRef', 'amountInExpenseCurrency', 'share']);
    text(refund.participant, `${path}.participant`, { max: 120 });
    const expenseRef = String(refund.expenseRef);
    const expense = transactionByRef.get(expenseRef);
    if (row.purpose !== 'REIMBURSEMENT' || row.type !== 'INCOME' ||
        typeof refund.expenseRef !== 'string' || expense?.type !== 'EXPENSE' ||
        (expense.purpose ?? 'ORDINARY') !== 'ORDINARY' || expense.recurringPaymentRef != null ||
        new Date(String(expense.occurredAt)).getTime() !== new Date(String(row.occurredAt)).getTime())
      fail(path, 'Refund must link an ordinary expense recorded at the same time');
    if (refund.debtRef != null) {
      const debtRef = String(refund.debtRef);
      const pair = JSON.stringify([debtRef, expenseRef]);
      if (typeof refund.debtRef !== 'string' || linkedDebts.has(pair) ||
          (debtOrigins.get(debtRef) !== expenseRef && !growthPairs.has(pair)))
        fail(`${path}.debtRef`, 'Refund must link a participant debt from the same expense');
      linkedDebts.add(pair);
    }
    decimal(refund.amountInExpenseCurrency, `${path}.amountInExpenseCurrency`);
    const amount = new ExactDecimal(String(refund.amountInExpenseCurrency));
    if (!amount.eq(amount.toDecimalPlaces(30)) || amount.gte('1e35'))
      fail(`${path}.amountInExpenseCurrency`, 'Refund amount exceeds supported precision');
    if (accountByRef.get(String(expense.accountRef))?.currency === accountByRef.get(String(row.accountRef))?.currency &&
        !amount.eq(String(row.amount)))
      fail(`${path}.amountInExpenseCurrency`, 'Same-currency refund amounts must match');
    if (refund.share != null) {
      decimal(refund.share, `${path}.share`);
      const share = new ExactDecimal(String(refund.share));
      if (share.lt(amount) || share.gt(String(expense.amount)) || !share.eq(share.toDecimalPlaces(30)))
        fail(`${path}.share`, 'Expected a share within the expense and at least the refund amount');
    }
    const current = refunds.get(expenseRef) ?? {
      count: 0, total: new ExactDecimal(String(expense.economicAmount ?? expense.amount)),
    };
    current.count++;
    current.total = current.total.plus(amount);
    if (current.count > 20 || current.total.gt(String(expense.amount)))
      fail(path, 'Refund allocations exceed the shared expense');
    refunds.set(expenseRef, current);
  }
  for (const [index, growth] of growths.entries()) {
    const ref = String(growth.transactionRef);
    const refund = refunds.get(ref);
    if (refund) {
      refund.total = refund.total.plus(String(growth.amount));
      if (refund.total.gt(String(transactionByRef.get(ref)!.amount)))
        fail(`data.debtGrowths[${index}].amount`, 'Debt and refund allocations exceed the shared expense');
    }
  }
}
