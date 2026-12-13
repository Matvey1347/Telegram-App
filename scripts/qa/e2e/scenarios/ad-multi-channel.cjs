const { addDays, dayKey, assert, money, chooseDate, eventually } = require('../lib/harness.cjs');
const { sellAd, openDealFromFinance, readSale } = require('../lib/ad-sales.cjs');

module.exports = {
  slug: 'ad-multi', name: 'Ad on several channels: create, then reschedule one placement',
  async run(ctx) {
    const today = dayKey(new Date());
    const [first, second] = [addDays(today, 3), addDays(today, 5)];
    const advertiser = 'adm_' + ctx.marker.split('-').pop();
    const titles = ctx.channels.map((channel) => channel.title);

    let sale = await sellAd(ctx, { advertiser, channelTitles: titles, dates: [first], paidDay: addDays(today, -1), total: 200 });
    assert.equal(sale.placements.length, 2, 'one placement per selected channel');
    assert.deepEqual(sale.placements.map((p) => p.telegramChannelId).sort(), ctx.channels.map((c) => c.id).sort());
    assert.ok(sale.placements.every((p) => dayKey(p.scheduledAt) === first));
    assert.equal(sale.payments[0].allocations.length, 2);
    assert.equal(sale.payments[0].allocations.reduce((sum, a) => sum + money(a.amount), 0), 200);
    assert.equal((await ctx.readApi('/dashboard/summary?dateFrom=' + first + '&dateTo=' + first)).advertisingRevenueForPeriod, 200);

    // Edit: move only the first channel's placement; the other stays put.
    await openDealFromFinance(ctx, sale);
    await ctx.page.getByRole('button', { name: 'Edit placement ' + titles[0], exact: true }).click();
    await chooseDate(ctx.page, ctx.page.getByRole('button', { name: 'Select Publication date' }), second);
    await ctx.page.getByRole('button', { name: 'Save changes', exact: true }).click();
    sale = await eventually(() => readSale(ctx, advertiser), (s) => s.placements.some((p) => dayKey(p.scheduledAt) === second), 'reschedule committed');
    const moved = sale.placements.find((p) => p.telegramChannelId === ctx.channels[0].id);
    const kept = sale.placements.find((p) => p.telegramChannelId === ctx.channels[1].id);
    assert.equal(dayKey(moved.scheduledAt), second);
    assert.equal(dayKey(kept.scheduledAt), first);
    assert.equal(sale.payments.length, 1, 'rescheduling must not duplicate the payment');
    assert.equal(sale.payments[0].allocations.reduce((sum, a) => sum + money(a.amount), 0), 200);
    assert.equal((await ctx.readApi('/dashboard/summary?dateFrom=' + second + '&dateTo=' + second)).advertisingRevenueForPeriod, 100);
  },
};
