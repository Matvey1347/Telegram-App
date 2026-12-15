import React from 'react';

const COMPACT_FROM = 4;

// Rows for the grid of the transaction details sheet (label / value pairs).
export function SharedExpenseBreakdownRows({ breakdown, currency, fmt, t }) {
  const { total, refunded, refundedTotal, debts, debtsTotal, own } = breakdown;
  return <>
    <span>{t('Сума витрати', 'Expense amount')}</span><b>{fmt(total, currency)}</b>
    {refunded.length > 0 && <>
      <span>{t('Повернули зараз', 'Received now')}</span><b>{fmt(refundedTotal, currency)}</b>
      {refunded.map((row, index) => <React.Fragment key={row.id || index}>
        <span className="breakdown-sub">{row.name} → {row.accountName}</span><b>{fmt(row.received, row.currency)}</b>
      </React.Fragment>)}
    </>}
    {debts.length > 0 && <>
      <span>{t('Записано в борги', 'Recorded as debts')}</span><b>{fmt(debtsTotal, currency)}</b>
      {debts.length < COMPACT_FROM
        ? debts.map((row, index) => <React.Fragment key={index}><span className="breakdown-sub">{row.name}</span><b>{fmt(row.amount, currency)}</b></React.Fragment>)
        : <details className="breakdown-debts">
          <summary>{t('Показати борги', 'Show debts')} ({debts.length})</summary>
          <div className="breakdown-debts-grid">
            {debts.map((row, index) => <React.Fragment key={index}><span>{row.name}</span><b>{fmt(row.amount, currency)}</b></React.Fragment>)}
          </div>
        </details>}
    </>}
    <span>{t('Твоя частка', 'Your share')}</span><b>{fmt(own, currency)}</b>
  </>;
}
