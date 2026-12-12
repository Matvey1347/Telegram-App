import { economicAmount } from './analytics-groups';

// Detail rows for a transaction that repays an open debt only in part.
// The debt stays in the open-debt list only while it has a remaining balance,
// so a linked debt that is present means this settlement was partial.
// Full settlements, ordinary transactions and debt-origin entries get no rows.
export function partialSettlementRows(transaction, debts, { t, fmt }) {
  if (!transaction.debtSettlementDebtId) return [];
  const debt = debts.find((item) => item.id === transaction.debtSettlementDebtId);
  if (!debt) return [];
  const spending = economicAmount(transaction);
  const currency = transaction.currency || debt.currency;
  return [
    [t('Статус', 'Status'), t('Часткове повернення', 'Partial repayment')],
    [t('Борг', 'Debt'), debt.name],
    [t('Пішло в борг', 'Applied to debt'), fmt(Math.max(0, transaction.amount - spending), currency)],
    [t('Фактичні витрати', 'Actual spending'), fmt(spending, currency)],
    [t('Залишок боргу', 'Debt remaining'), fmt(debt.remaining, debt.currency || currency)],
  ];
}
