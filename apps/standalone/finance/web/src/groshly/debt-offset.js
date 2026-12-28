// Open "owed to me" debts that can pay off one "I owe" debt without moving money.
export function offsetCandidates(debt, debts, currencyOf) {
  if (debt.direction !== 'owe') return [];
  const currency = currencyOf(debt);
  return debts.filter((item) =>
    item.id !== debt.id && item.direction === 'owed' && item.remaining > 0 && currencyOf(item) === currency);
}

export function offsetLimit(debt, counter) {
  return counter ? Math.min(debt.remaining, counter.remaining) : 0;
}

// Rows for the repayment history of a debt: what was paid, when and how.
export function settlementHistoryRows(debt, { t, fmt }) {
  return (debt.settlements || []).map((entry) => ({
    id: entry.id,
    label: `${entry.date} · ${entry.counterDebtName
      ? `${t('Взаємозалік', 'Offset')}: ${entry.counterDebtName}`
      : t('Через рахунок', 'Through an account')}`,
    amount: fmt(entry.amount, debt.currency),
  }));
}
