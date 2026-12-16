// Breakdown shown in the transaction details of a shared expense:
// total, refunded at once, written to debts, and the user's own (net) share.
const num = (value) => Number(value) || 0;
const round = (value) => Math.round(value * 100) / 100;

export function sharedExpenseBreakdown(tx, debts = []) {
  const participants = tx.sharedParticipants ?? [];
  const refunds = tx.refunds ?? [];
  if (!participants.length && !refunds.length) return null;
  const refunded = refunds.map((refund) => ({
    id: refund.id, name: refund.name, accountId: refund.accountId, accountName: refund.accountName,
    amount: num(refund.amountInExpenseCurrency ?? refund.amount), received: num(refund.amount), currency: refund.currency,
  }));
  // Each refund belongs to exactly one participant: match by name and account, never pooled by name alone.
  const used = new Set();
  const refundFor = (participant) => {
    const wanted = participant.refund?.accountId;
    const index = refunded.findIndex((row, i) => !used.has(i) && row.name === participant.name && (!wanted || row.accountId === wanted));
    const fallback = index >= 0 ? index : refunded.findIndex((row, i) => !used.has(i) && row.name === participant.name);
    if (fallback >= 0) used.add(fallback);
    return fallback >= 0 ? refunded[fallback] : undefined;
  };
  const rows = participants.map((participant) => {
    const share = num(participant.amount);
    const match = participant.refund ? refundFor(participant) : undefined;
    const refundedPart = match ? Math.min(share, match.amount) : 0;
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
