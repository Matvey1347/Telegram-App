// Breakdown shown in the transaction details of a shared expense:
// total, refunded at once, written to debts, and the user's own (net) share.
const num = (value) => Number(value) || 0;
const round = (value) => Math.round(value * 100) / 100;

export function sharedExpenseBreakdown(tx, debts = []) {
  const participants = tx.sharedParticipants ?? [];
  const refunds = tx.refunds ?? [];
  if (!participants.length && !refunds.length) return null;
  const refundedByName = new Map();
  const refunded = refunds.map((refund) => {
    const amount = num(refund.amountInExpenseCurrency ?? refund.amount);
    refundedByName.set(refund.name, round((refundedByName.get(refund.name) ?? 0) + amount));
    return { id: refund.id, name: refund.name, accountName: refund.accountName, amount, received: num(refund.amount), currency: refund.currency };
  });
  const rows = participants.map((participant) => {
    const share = num(participant.amount);
    const refundedPart = participant.refund ? Math.min(share, refundedByName.get(participant.name) ?? 0) : 0;
    if (participant.refund) refundedByName.set(participant.name, round((refundedByName.get(participant.name) ?? 0) - refundedPart));
    const debt = participant.debtId ? debts.find((item) => item.id === participant.debtId) : undefined;
    return { name: debt?.name || participant.name, amount: round(share - refundedPart) };
  }).filter((row) => row.amount > 0);
  const refundedTotal = round(refunded.reduce((sum, row) => sum + row.amount, 0));
  const debtsTotal = round(rows.reduce((sum, row) => sum + row.amount, 0));
  const total = num(tx.amount);
  return {
    total, refunded, refundedTotal, debts: rows, debtsTotal,
    own: tx.economicAmount != null ? num(tx.economicAmount) : Math.max(0, round(total - refundedTotal - debtsTotal)),
  };
}
