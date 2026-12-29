const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'v2-pay-client-leads',
  name: 'v2: pay one shared lead count across two deals on a phone',
  fixtures: { channels: ['Alpha', 'Beta'], adProducts: false },
  async run(ctx) {
    const { db, workspaceId, page, marker, channels } = ctx;
    const client = await db.telegramAdvertiser.create({ data: {
      workspaceId, displayName: marker, leadUnitPrice: '2.35', leadCurrency: 'USD',
    } });
    const advertised = await db.telegramAdvertiserChannel.create({ data: {
      workspaceId, advertiserId: client.id, title: 'Client target',
    } });
    const link = await db.telegramAdvertiserLink.create({ data: {
      workspaceId, advertiserId: client.id, advertiserChannelId: advertised.id, channelName: 'Client target',
      addedOn: new Date(), url: 'https://t.me/e2e_target', normalizedUrl: 't.me/e2e_target',
    } });
    const sales = [];
    for (const channel of channels) {
      const sale = await db.telegramAdSale.create({ data: {
        workspaceId, advertiserId: client.id, advertiserName: marker, settlementCurrency: 'USD',
        status: 'CONFIRMED', dealKind: 'LEADS', leadUnitPrice: '2.35',
      } });
      await db.telegramAdSalePlacement.create({ data: {
        workspaceId, telegramAdSaleId: sale.id, telegramChannelId: channel.id, status: 'SCHEDULED',
        scheduledAt: new Date(Date.now() + 86400000), timezone: 'UTC', pricingMode: 'FIXED',
        expectedViews: 0, recommendedPrice: 0, minimumPrice: 0, agreedPrice: 0, currency: 'USD',
        advertiserLinkId: link.id, creativeSnapshot: { text: 'https://t.me/e2e_target' },
      } });
      sales.push(sale);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + '/new/ad-sales/sales');
    await page.getByRole('button', { name: 'Leads paid', exact: true }).click({ timeout: 60000 });
    await page.getByRole('button', { name: 'Client', exact: true }).click();
    await page.getByRole('option', { name: new RegExp(marker) }).click();
    assert.equal(await page.getByText('Client target', { exact: true }).count(), 2);
    await page.getByRole('button', { name: 'Select all', exact: true }).click();
    await eventually(() => page.getByLabel('Price per lead', { exact: true }).inputValue(), (value) => Number(value) === 2.35, 'saved client price');
    await page.getByLabel('Lead count', { exact: true }).fill('7');
    assert.match(await page.getByTestId('pay-leads-total').innerText(), /16[.,]45/);
    await page.getByRole('button', { name: 'Record leads payment', exact: true }).click();
    const payments = await eventually(() => db.telegramAdSalePayment.findMany({ where: { workspaceId, telegramAdSaleId: { in: sales.map(s => s.id) } } }),
      (rows) => rows.length === 2, 'two payment receipts');
    assert.equal(payments.reduce((sum, payment) => sum + Math.round(Number(payment.amount) * 100), 0), 1645);
    assert.deepEqual(payments.map(payment => Number(payment.amount)).sort((a, b) => a - b), [7.05, 9.4]);
  },
};
