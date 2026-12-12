const { addDays, dayKey, assert, money, eventually } = require('../lib/harness.cjs');
const { sellAd, openDealFromFinance, readSale } = require('../lib/ad-sales.cjs');

module.exports = {
  slug: 'deal-tx', name: 'Deal transaction: receipt visible in Finance, amount edited from the deal',
  fixtures: { channels: ['Alpha'] },
  async run(ctx) {
    const today = dayKey(new Date());
    const paidDay = addDays(today, -1);
    const advertiser = 'dtx_' + ctx.marker.split('-').pop();
    let sale = await sellAd(ctx, { advertiser, channelTitles: [ctx.channels[0].title], dates: [addDays(today, 2)], paidDay, total: 100 });
    assert.equal(money(sale.payments[0].transaction.amount), 100);
    assert.equal(sale.payments[0].transaction.accountId, ctx.account.id);

    await openDealFromFinance(ctx, sale);
    await ctx.page.getByRole('button', { name: 'Edit transaction', exact: true }).click();
    await ctx.page.getByLabel('Amount (USD)', { exact: true }).fill('60');
    await ctx.page.getByText(/Revenue allocations ·/).click();
    await ctx.page.getByLabel(/Allocation for /).first().fill('60');
    await ctx.page.getByRole('button', { name: 'Save changes', exact: true }).click();
    sale = await eventually(() => readSale(ctx, advertiser), (s) => money(s?.payments[0]?.amount) === 60, 'payment amount saved');

    const payment = sale.payments[0];
    assert.equal(sale.payments.length, 1);
    assert.equal(money(payment.transaction.amount), 60, 'ledger transaction follows the payment');
    assert.equal(payment.allocations.reduce((sum, a) => sum + money(a.amount), 0), 60);
    assert.equal(money(sale.placements[0].agreedPrice), 100, 'agreed price is not the received amount');
    assert.equal(dayKey(payment.paidAt), paidDay, 'edit keeps the payment date');
    assert.equal((await ctx.readApi('/dashboard/summary?dateFrom=' + paidDay + '&dateTo=' + paidDay)).cashFlowForPeriod.income, 60);
    const ledger = await ctx.db.transaction.findMany({ where: { workspaceId: ctx.workspaceId, deletedAt: null, type: 'income' } });
    assert.equal(ledger.length, 1, 'no duplicated cash row');
  },
};
