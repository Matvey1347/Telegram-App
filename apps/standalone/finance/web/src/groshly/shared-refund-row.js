import { parseMoneyInput } from './money-input';

// One participant of a shared expense ("Додати повернення") is either money
// received right now or a debt (new, or one of the existing debts). The row
// keeps the server-facing shape: debtId is 'refund' | 'new' | <debt id>.
export const REFUND_METHOD = 'refund';
export const DEBT_METHOD = 'debt';

export const rowMethod = (row) => (row.debtId === 'refund' ? REFUND_METHOD : DEBT_METHOD);

export const rowDebtMode = (row) => {
  if (row.debtId && row.debtId !== 'new' && row.debtId !== 'refund') return 'existing';
  return row.debtMode === 'existing' ? 'existing' : 'new';
};

const sameMoney = (a, b) => Math.abs((parseMoneyInput(a) || 0) - (parseMoneyInput(b) || 0)) < 0.000001;

// The received amount only needs its own field when it cannot equal the share:
// another currency, or a partial refund saved earlier.
export function refundNeedsOwnAmount(row, sameCurrency) {
  if (rowMethod(row) !== REFUND_METHOD) return false;
  if (!sameCurrency) return true;
  return row.refundAmount !== undefined && row.refundAmount !== '' && !sameMoney(row.refundAmount, row.amount);
}

export function chooseMethod(row, method, defaultAccountId) {
  if (method === REFUND_METHOD) {
    return {
      ...row, debtId: 'refund', debtMode: undefined,
      refundAccountId: row.refundAccountId || defaultAccountId, refundAmount: row.amount || '',
    };
  }
  return { ...row, debtId: 'new', debtMode: 'new', refundAccountId: undefined, refundAmount: undefined, refundDebtId: undefined };
}

export function chooseDebtMode(row, mode) {
  return { ...row, debtId: 'new', debtMode: mode, person: '' };
}

// Keeps the single visible amount equal to the received amount while they are
// the same currency; a separate field is shown (and left alone) otherwise.
export function withShareAmount(row, amount, sameCurrency) {
  const next = { ...row, amount };
  return rowMethod(row) === REFUND_METHOD && !refundNeedsOwnAmount(row, sameCurrency) ? { ...next, refundAmount: amount } : next;
}

// A partial refund saved earlier keeps its amount when the account changes
// inside the same currency; otherwise the received amount follows the share.
export function withRefundAccount(row, accountId, sameCurrency, wasSameCurrency = true) {
  const keepPartial = sameCurrency && wasSameCurrency && refundNeedsOwnAmount(row, true);
  return { ...row, refundAccountId: accountId, refundAmount: keepPartial ? row.refundAmount : sameCurrency ? row.amount || '' : '' };
}

export function isRowValid(row, { eligibleDebtIds, accountExists }) {
  if (!(parseMoneyInput(row.amount) > 0)) return false;
  if (rowMethod(row) === REFUND_METHOD) return Boolean(row.person?.trim()) && parseMoneyInput(row.refundAmount) > 0 && accountExists;
  if (row.debtId && row.debtId !== 'new') return eligibleDebtIds.has(row.debtId);
  return rowDebtMode(row) === 'new' && Boolean(row.person?.trim());
}
